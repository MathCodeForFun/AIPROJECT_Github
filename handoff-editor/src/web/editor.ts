import { indentWithTab } from "@codemirror/commands";
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Annotation, Compartment, EditorState, Extension, TransactionSpec } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, keymap, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { findGaps, Gap } from "../core/gaps";
import { EditMemory, Offer } from "../core/patterns";
import type { Selection } from "../shared";
import { api, ApiError } from "./api";

const SAVE_DELAY_MS = 500;
const TYPING_PAUSE_MS = 1200;
const MAX_WATCHED_CHARS = 500_000;

/** Marks changes that came from disk or the AI, not from the user's typing. */
const external = Annotation.define<boolean>();

interface Tab {
  path: string;
  state: EditorState;
  /** What the file holds on disk, as far as we know. */
  saved: string;
  /** Set when the disk copy changed under unsaved typing. */
  conflict: string | undefined;
  saveTimer?: number;
  saving?: Promise<void>;
  learnTimer?: number;
  baseline: string;
  memory: EditMemory;
}

export interface EditorEvents {
  tabs(): void;
  selection(): void;
  offer(path: string, offer: Offer, text: string): void;
  fill(path: string, line: number): void;
  problem(message: string): void;
}

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--c-key)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--c-str)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--c-num)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.heading], color: "var(--c-fn)" },
  { tag: [t.typeName, t.className, t.tagName, t.attributeName], color: "var(--c-type)" },
  { tag: [t.comment, t.meta], color: "var(--muted)", fontStyle: "italic" },
  { tag: t.link, textDecoration: "underline" },
  { tag: t.strong, fontWeight: "bold" },
]);

class GapButton extends WidgetType {
  constructor(private readonly line: number, private readonly run: (line: number) => void) {
    super();
  }
  eq(other: GapButton) {
    return other.line === this.line;
  }
  toDOM() {
    const button = document.createElement("button");
    button.className = "gap-button quiet";
    button.textContent = "Fill this gap";
    button.onclick = () => this.run(this.line);
    return button;
  }
  ignoreEvent() {
    return true;
  }
}

export class Editor {
  readonly tabs: Tab[] = [];
  active: Tab | undefined;
  private readonly view: EditorView;
  private readonly gapButtons = new Compartment();
  private aiOn = true;

  constructor(parent: HTMLElement, private readonly on: EditorEvents) {
    this.view = new EditorView({ parent });
  }

  // ---- Tabs ----

  async open(path: string) {
    let tab = this.tabs.find((x) => x.path === path);
    if (!tab) {
      const { text } = await api<{ text: string }>("read", { path });
      tab = this.tabs.find((x) => x.path === path);
      if (!tab) {
        tab = { path, state: this.newState(path, text), saved: text, conflict: undefined, baseline: text, memory: new EditMemory() };
        this.tabs.push(tab);
        void this.loadLanguage(tab);
      }
    }
    this.show(tab);
  }

  private show(tab: Tab | undefined) {
    this.active = tab;
    if (tab) {
      this.view.setState(tab.state);
      this.setGapButtons();
      this.view.focus();
    }
    this.on.tabs();
    this.on.selection();
  }

  async close(tab: Tab) {
    if (tab.conflict !== undefined) throw new Error("Choose which version of the file to keep first.");
    await this.save(tab);
    if (text(tab) !== tab.saved) return; // Something stopped the save, and was reported.
    this.take(tab);
  }

  /** Takes a tab away without saving it. */
  private take(tab: Tab) {
    clearTimeout(tab.saveTimer);
    clearTimeout(tab.learnTimer);
    const i = this.tabs.indexOf(tab);
    if (i < 0) return;
    this.tabs.splice(i, 1);
    if (this.active === tab) this.show(this.tabs[i] ?? this.tabs[i - 1]);
    else this.on.tabs();
  }

  /** Renames a file, and keeps its tab open with its undo history. */
  async rename(from: string, to: string) {
    if (this.tabs.some((x) => x.path === to)) throw new Error(`${to} is still open in a tab. Close it first.`);
    const tab = this.tabs.find((x) => x.path === from);
    if (!tab) return void (await api("rename", { from, to }));
    await this.save(tab);
    if (this.unsaved(tab)) throw new Error(`${from} isn't saved yet. Sort that out first, then try again.`);
    await this.hold(tab, api("rename", { from, to }).then(() => void (tab.path = to)));
    this.dispatch(tab, { effects: label.reconfigure(labelled(to)) });
    void this.loadLanguage(tab);
    this.on.tabs();
    this.on.selection();
  }

  /** Deletes a file, along with anything typed in it. */
  async delete(path: string) {
    const tab = this.tabs.find((x) => x.path === path);
    if (!tab) return void (await api("delete", { path }));
    clearTimeout(tab.saveTimer);
    while (tab.saving) await tab.saving;
    try {
      await this.hold(tab, api("delete", { path }));
    } catch (error) {
      if (this.unsaved(tab)) this.scheduleSave(tab);
      throw error;
    }
    this.take(tab);
  }

  /** Makes saving and refreshing wait until the file has been moved or deleted. */
  private async hold(tab: Tab, work: Promise<unknown>) {
    tab.saving = work.then(() => undefined, () => undefined);
    try {
      await work;
    } finally {
      tab.saving = undefined;
    }
  }

  closeAll() {
    for (const tab of this.tabs) {
      clearTimeout(tab.saveTimer);
      clearTimeout(tab.learnTimer);
    }
    this.tabs.length = 0;
    this.show(undefined);
  }

  private newState(path: string, doc: string) {
    return EditorState.create({
      doc,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        keymap.of([indentWithTab]),
        syntaxHighlighting(colors),
        language.of([]),
        this.gapButtons.of([]),
        label.of(labelled(path)),
        EditorView.updateListener.of((update) => this.updated(update)),
      ],
    });
  }

  private async loadLanguage(tab: Tab) {
    const { path } = tab;
    const found = LanguageDescription.matchFilename(languages, path.split("/").at(-1)!);
    const support = found ? await found.load().catch(() => undefined) : [];
    if (support && tab.path === path) this.dispatch(tab, { effects: language.reconfigure(support) });
  }

  private dispatch(tab: Tab, spec: TransactionSpec) {
    if (tab === this.active) this.view.dispatch(spec);
    else tab.state = tab.state.update(spec).state;
  }

  // ---- Typing ----

  private updated(update: ViewUpdate) {
    const tab = this.active!;
    tab.state = update.state;
    if (update.selectionSet || update.docChanged) this.on.selection();
    if (!update.docChanged) return;
    if (!update.transactions.some((tr) => tr.annotation(external))) {
      this.scheduleSave(tab);
      this.watch(tab, update.transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo")));
    }
    this.on.tabs();
  }

  setAi(on: boolean) {
    this.aiOn = on;
    for (const tab of this.tabs) this.rebase(tab);
    if (this.active) this.setGapButtons();
  }

  private rebase(tab: Tab) {
    clearTimeout(tab.learnTimer);
    tab.baseline = text(tab);
  }

  /** Looks for repeated hand edits once the user pauses. This never contacts the AI. */
  private watch(tab: Tab, undoing: boolean) {
    if (!this.aiOn || undoing || tab.state.doc.length > MAX_WATCHED_CHARS) return this.rebase(tab);
    clearTimeout(tab.learnTimer);
    tab.learnTimer = window.setTimeout(() => {
      const before = tab.baseline;
      this.rebase(tab);
      const offer = tab.memory.observe(before, tab.baseline);
      if (!offer) return;
      tab.memory.markHandled(offer.signature);
      this.on.offer(tab.path, offer, tab.baseline);
    }, TYPING_PAUSE_MS);
  }

  selection(): Selection | undefined {
    if (!this.active) return undefined;
    const { doc, selection } = this.active.state;
    const { from, to, empty } = selection.main;
    if (empty) return { path: this.active.path, from: 0, to: 0, text: "" };
    return { path: this.active.path, from: doc.lineAt(from).number, to: doc.lineAt(to).number, text: doc.sliceString(from, to) };
  }

  gaps(): Gap[] {
    return this.active ? gapsIn(this.active.state) : [];
  }

  private setGapButtons() {
    const plugin = this.aiOn ? gapPlugin((line) => this.active && this.on.fill(this.active.path, line)) : [];
    this.view.dispatch({ effects: this.gapButtons.reconfigure(plugin) });
  }

  // ---- Saving ----

  private scheduleSave(tab: Tab) {
    clearTimeout(tab.saveTimer);
    tab.saveTimer = window.setTimeout(() => void this.save(tab), SAVE_DELAY_MS);
  }

  unsaved(tab: Tab) {
    return text(tab) !== tab.saved;
  }

  private async save(tab: Tab): Promise<void> {
    clearTimeout(tab.saveTimer);
    while (tab.saving) await tab.saving;
    if (tab.conflict !== undefined || !this.unsaved(tab)) return;
    const sent = text(tab);
    tab.saving = (async () => {
      try {
        await api("save", { path: tab.path, text: sent, base: tab.saved });
        tab.saved = sent;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) await this.pull(tab);
        else this.on.problem(`Couldn't save ${tab.path}. ${(error as Error).message}`);
      }
    })();
    await tab.saving;
    tab.saving = undefined;
    this.on.tabs();
  }

  /** Saves everything, so the AI works from what is on screen. */
  async saveAll() {
    await Promise.all(this.tabs.map((tab) => this.save(tab)));
    const stuck = this.tabs.find((tab) => this.unsaved(tab));
    if (stuck) throw new Error(`${stuck.path} isn't saved yet. Sort that out first, then try again.`);
  }

  /** Picks up changes made outside this editor, such as by the AI. */
  async refresh(path?: string) {
    await Promise.all(
      this.tabs
        .filter((tab) => path === undefined || tab.path === path)
        .map(async (tab) => {
          while (tab.saving) await tab.saving;
          await this.pull(tab);
        }),
    );
    this.on.tabs();
  }

  private async pull(tab: Tab) {
    const { path } = tab;
    let disk: string;
    try {
      disk = (await api<{ text: string }>("read", { path })).text;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && tab.path === path && this.tabs.includes(tab)) this.drop(tab);
      return;
    }
    if (disk === tab.saved) return;
    if (disk === text(tab)) tab.saved = disk;
    else if (this.unsaved(tab)) tab.conflict = disk;
    else this.replace(tab, disk);
  }

  /** The file was deleted. Keep the tab only if it holds typing that isn't saved. */
  private drop(tab: Tab) {
    if (this.unsaved(tab)) return this.on.problem(`${tab.path} was deleted, but you have unsaved changes in it. Copy them before closing the tab.`);
    this.take(tab);
  }

  async resolveConflict(keepMine: boolean) {
    const tab = this.active;
    if (tab?.conflict === undefined) return;
    const disk = tab.conflict;
    tab.conflict = undefined;
    if (keepMine) {
      tab.saved = disk;
      await this.save(tab);
    } else this.replace(tab, disk);
    this.on.tabs();
  }

  /** Changes only the part that differs, which keeps the cursor and undo history. */
  private replace(tab: Tab, next: string) {
    const now = text(tab);
    let from = 0;
    while (from < now.length && from < next.length && now[from] === next[from]) from++;
    let tail = 0;
    while (tail < now.length - from && tail < next.length - from && now[now.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
    tab.saved = next;
    this.dispatch(tab, {
      changes: { from, to: now.length - tail, insert: next.slice(from, next.length - tail) },
      annotations: external.of(true),
    });
    this.rebase(tab);
  }
}

const language = new Compartment();
const label = new Compartment();
const labelled = (path: string) => EditorView.contentAttributes.of({ "aria-label": path });
const text = (tab: Tab) => tab.state.doc.toString();

function gapsIn(state: EditorState): Gap[] {
  try {
    return findGaps(state.doc.toString());
  } catch {
    return []; // Usually a marker that is still being typed.
  }
}

function gapPlugin(run: (line: number) => void): Extension {
  const build = (view: EditorView): DecorationSet =>
    Decoration.set(gapsIn(view.state).map((g) => Decoration.widget({ widget: new GapButton(g.markerLine, run), side: 1 }).range(view.state.doc.line(g.markerLine + 1).to)));
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) this.decorations = build(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}
