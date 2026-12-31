import type { Hunk } from "../core/diff";
import type { Offer } from "../core/patterns";
import { runKind } from "../core/run";
import { AppState, Approval, DEFAULT_FILE, FinishRequest, Mode, MODELS, OneOffResult, Proposal, SERVICES, serviceOf } from "../shared";
import { startAccounts } from "./account";
import { api, ApiError, chat, KEY_NOTE } from "./api";
import { $, ask, el, markdown } from "./dom";
import { Editor } from "./editor";
import { FolderHost, openFolder } from "./folder";
import { GitHubHost, openCommit, openGitHub, renderAutoCommit, startAutoCommit } from "./github";
import { closeRun, runFile } from "./run";

let state: AppState;
const service = () => SERVICES[serviceOf(state.model)];
let files: string[] = [];
let moreFiles = false;
let working = false;
const openFolders = new Set<string>();
const log = $("log");
const message = $<HTMLTextAreaElement>("message");

const editor = new Editor($("editor"), {
  tabs: renderTabs,
  selection: renderContext,
  offer: showOffer,
  fill: (path, line) => void oneOff("Filling the gap", "fill", { path, line }),
  problem: (text) => showProblem(text),
});

// ---- Chat log ----

function add(node: HTMLElement) {
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.append(node);
  if (atEnd) log.scrollTop = log.scrollHeight;
  return node;
}
const follow = () => {
  if (log.scrollHeight - log.scrollTop - log.clientHeight < 160) log.scrollTop = log.scrollHeight;
};
const note = (text: string) => add(el("div", { class: "step" }, text));

function showProblem(text: string, needsKey = false) {
  const card = el("div", { class: "card bad", role: "alert" }, el("p", {}, text));
  if (needsKey) card.append(el("div", { class: "row" }, el("button", { click: () => void connect() }, `Connect to ${service().name}`)));
  add(card);
}

/** Runs something, and puts any failure in the chat. */
async function guard(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    if (error instanceof ApiError && error.message === "Stopped.") note("Stopped.");
    else showProblem((error as Error).message, error instanceof ApiError && error.needsKey);
  }
}

async function whileWorking(work: () => Promise<unknown>) {
  if (working) return showProblem("The AI is still working. Stop it or wait for it to finish.");
  working = true;
  renderComposer();
  await guard(async () => {
    await editor.saveAll();
    await work();
  });
  working = false;
  renderComposer();
}

async function send() {
  const text = message.value.trim();
  if (!text || working || state.mode === "manual") return;
  await whileWorking(async () => {
    const selection = editor.selection();
    message.value = "";
    add(el("div", { class: "me" }, text));
    log.scrollTop = log.scrollHeight;

    let bubble: HTMLElement | undefined;
    let reply = "";
    let thinking: HTMLElement | undefined = note("Thinking…");
    const steps = new Map<string, HTMLElement>();
    const settle = () => {
      thinking?.remove();
      thinking = undefined;
    };
    const wait = () => {
      settle();
      thinking = note("Thinking…");
    };
    try {
      for await (const event of chat(text, selection)) {
        if (event.type === "text") {
          settle();
          bubble ??= add(el("div", { class: "ai" }));
          reply += event.delta;
          bubble.replaceChildren(...markdown(reply));
        } else if (event.type === "restart") {
          bubble?.remove();
          bubble = undefined;
          reply = "";
          wait();
        } else if (event.type === "tool") {
          settle();
          bubble = undefined;
          reply = "";
          steps.set(event.id, note(`${event.label}…`));
        } else if (event.type === "tool_done") {
          finishStep(steps.get(event.id), event.ok, event.detail);
          wait();
        } else if (event.type === "approval") {
          showApproval(event.id, event.command);
        } else if (event.type === "file") {
          void editor.refresh(event.path);
        } else if (event.type === "proposal") {
          settle();
          showProposal(event.proposal);
        } else {
          settle();
          if (event.type === "error") {
            if (event.message === "Stopped.") note("Stopped.");
            else showProblem(event.message, event.needsKey);
          }
          if (event.changed.length) showChanged(event.changed);
        }
        follow();
      }
    } catch (error) {
      if (!message.value) message.value = text; // Don't lose what they wrote.
      throw error;
    } finally {
      settle();
      log.querySelectorAll(".approval").forEach((card) => card.remove());
      await Promise.all([editor.refresh(), loadFiles()]);
    }
  });
}

function finishStep(step: HTMLElement | undefined, ok: boolean, detail: string) {
  if (!step) return;
  const label = step.textContent!.replace(/…$/, "");
  const failed = ok ? "" : " bad";
  if (!detail) step.textContent = label;
  else step.replaceWith(el("details", { class: `step${failed}` }, el("summary", {}, ok ? label : `${label} (didn't work)`), el("pre", {}, detail)));
}

function showApproval(id: string, command: string) {
  const answer = (value: Approval) => () => {
    card.remove();
    void guard(() => api("approve", { id, answer: value }));
  };
  const card = add(
    el(
      "div",
      { class: "card approval" },
      el("p", {}, el("b", {}, "Run this command?"), " It runs on your computer, and undo can't reverse what it does."),
      el("pre", {}, command),
      el(
        "div",
        { class: "row" },
        el("button", { click: answer("once") }, "Run"),
        el("button", { class: "quiet", click: answer("all") }, "Run all for this message"),
        el("button", { class: "quiet", click: answer("no") }, "Don't run"),
      ),
    ),
  );
}

function showChanged(changed: string[]) {
  const undo = el("button", { class: "quiet" }, "Undo these changes");
  const card = add(el("div", { class: "card" }, el("p", {}, `Changed ${changed.join(", ")}.`), el("div", { class: "row" }, undo)));
  // Only the latest Auto changes can be undone.
  log.querySelectorAll(".undo").forEach((old) => old.remove());
  undo.classList.add("undo");
  undo.onclick = () =>
    guard(async () => {
      await editor.saveAll();
      const { restored, skipped } = await api<{ restored: string[]; skipped: string[] }>("undo");
      undo.remove();
      const parts = [restored.length ? `Restored ${restored.join(", ")}.` : "", skipped.length ? `Left ${skipped.join(", ")} alone, because it changed since.` : ""];
      card.append(el("p", {}, parts.filter(Boolean).join(" ") || "There was nothing left to undo."));
      await Promise.all([editor.refresh(), loadFiles()]);
    });
}

// ---- Suggestions ----

function showProposal(first: Proposal) {
  const card = add(el("div", { class: "card" }));
  const decide = (accept: boolean, hunks?: number[]) => () =>
    guard(async () => {
      await editor.saveAll();
      const p = await api<Proposal>("decide", { id: first.id, hunks, accept });
      render(p);
      if (!accept) return;
      await editor.refresh(p.path); // The file may have been renamed since.
      if (first.isNew) await loadFiles();
    });

  const render = (p: Proposal) => {
    const waiting = p.states.filter((s) => s === "pending" || s === "stale").length;
    const title = el("button", { class: "plain", click: () => void guard(() => editor.open(p.path)) }, p.path);
    title.disabled = p.isNew && !p.states.includes("accepted");
    card.replaceChildren(
      el("div", { class: "row" }, el("span", {}, el("b", {}, p.isNew ? "New file " : "Suggested change to "), title)),
      ...(p.summary ? [el("p", {}, p.summary)] : []),
      ...(p.hunks.length ? p.hunks.map((h) => renderHunk(p, h)) : [el("p", {}, "An empty file.")]),
      ...(waiting > 1 ? [el("div", { class: "row" }, el("button", { click: decide(true) }, `Accept all ${waiting}`), el("button", { class: "quiet", click: decide(false) }, "Reject all"))] : []),
    );
  };

  const renderHunk = (p: Proposal, h: Hunk) => {
    const status = p.states[h.id];
    const open = status === "pending" || status === "stale";
    const line = (kind: string, mark: string) => (text: string) => el("div", { class: kind }, `${mark} ${text}`);
    const label = { pending: `Line ${h.oldStart + 1}`, accepted: `Line ${h.oldStart + 1}: accepted`, rejected: `Line ${h.oldStart + 1}: rejected`, stale: "Your file changed here, so this no longer fits" }[status];
    return el(
      "div",
      { class: `hunk${open ? "" : " settled"}` },
      el(
        "div",
        { class: "row" },
        el("span", {}, label),
        ...(open
          ? [el("button", { click: decide(true, [h.id]) }, status === "stale" ? "Try again" : "Accept"), el("button", { class: "quiet", click: decide(false, [h.id]) }, "Reject")]
          : []),
      ),
      el("pre", {}, ...h.before.map(line("same", " ")), ...h.oldLines.map(line("old", "-")), ...h.newLines.map(line("new", "+")), ...h.after.map(line("same", " "))),
    );
  };
  render(first);
}

function showOffer(path: string, offer: Offer, text: string) {
  if (state.mode === "manual") return;
  const lines = text.split("\n");
  const request: FinishRequest = { path, examples: offer.examples, lines: offer.candidates.map((line) => ({ line, text: lines[line] })) };
  const n = offer.candidates.length;
  const card = add(
    el(
      "div",
      { class: "card" },
      el("p", {}, `You made the same edit twice in ${path}. ${n === 1 ? "1 more line looks" : `${n} more lines look`} similar.`),
      el(
        "div",
        { class: "row" },
        el("button", { click: () => (card.remove(), void oneOff("Finishing your edit", "finish", request)) }, "Finish the rest"),
        el("button", { class: "quiet", click: () => card.remove() }, "Not now"),
      ),
    ),
  );
}

async function oneOff(label: string, route: "fill" | "finish", body: object) {
  await whileWorking(async () => {
    const step = note(`${label}…`);
    try {
      const result = await api<OneOffResult>(route, body);
      if ("proposal" in result) showProposal(result.proposal);
      else if ("applied" in result) note(`${result.applied} Press Ctrl+Z in the file to undo.`);
      else note(result.nothing);
      await editor.refresh();
    } finally {
      step.remove();
    }
  });
}

// ---- Page ----

function renderTabs() {
  $("tabs").replaceChildren(
    ...editor.tabs.map((tab) => {
      const on = tab === editor.active;
      return el(
        "div",
        { class: `tab${on ? " on" : ""}` },
        el("button", { role: "tab", "aria-selected": String(on), title: tab.path, click: () => void guard(() => editor.open(tab.path)) }, tab.path.split("/").at(-1)!),
        el("button", { "aria-label": `Close ${tab.path}`, click: () => void guard(() => editor.close(tab)) }, "×"),
      );
    }),
  );
  const has = !!editor.active;
  $("editor").hidden = !has;
  $("welcome").hidden = has;
  $("run").hidden = !has || !runKind(editor.active!.path);
  $("conflict").hidden = editor.active?.conflict === undefined;
  $("save-state").textContent = !has ? "" : editor.tabs.some((tab) => editor.unsaved(tab)) ? "Saving…" : state?.github.repo ? "Draft saved" : state?.project ? "Saved to your account" : "Saved";
  for (const button of $("tree").querySelectorAll<HTMLElement>("button[data-path]")) button.setAttribute("aria-current", String(button.dataset.path === editor.active?.path));
}

function renderContext() {
  const s = editor.selection();
  $("context").textContent = !s || state?.mode === "manual" ? "" : s.from ? `Includes ${s.path}, ${s.from === s.to ? `line ${s.from}` : `lines ${s.from} to ${s.to}`}` : `Looking at ${s.path}`;
  const gaps = state?.mode === "manual" ? 0 : editor.gaps().length;
  $("fill").hidden = gaps < 2;
  $("fill").textContent = `Fill all ${gaps} gaps`;
}

function renderComposer() {
  const off = state.mode === "manual";
  message.disabled = off;
  message.placeholder = { manual: "The AI is off in Manual mode", assist: "Ask a question, or ask for a change", auto: "Give the AI a task to finish" }[state.mode];
  $("hint").textContent = { manual: "Switch to Assist or Auto to chat.", assist: "You approve every change.", auto: "Edits are saved right away." }[state.mode];
  $<HTMLButtonElement>("send").disabled = off || working;
  $("send").hidden = working;
  $("stop").hidden = !working;
}

function render() {
  $("folder").textContent = state.root.split(/[\\/]/).filter(Boolean).at(-1) ?? state.root;
  const { repo, branch } = state.github;
  $("folder").title = `${repo ? `${repo} on GitHub, branch ${branch}` : state.root}\nOpen another folder`;
  $("commit").hidden = !repo;
  renderAutoCommit(state);
  for (const radio of document.querySelectorAll<HTMLInputElement>("#modes input")) radio.checked = radio.value === state.mode;
  document.title = `${$("folder").textContent} - Handoff`;
  renderComposer();
  renderTabs();
  renderContext();
}

async function loadFiles() {
  ({ files, more: moreFiles } = await api<{ files: string[]; more: boolean }>("files"));
  renderTree();
}

/** Shows the project's main page, if it has one and nothing else is open. */
const openDefault = () => guard(async () => {
  if (!editor.active && files.includes(DEFAULT_FILE)) await editor.open(DEFAULT_FILE);
});

function renderTree() {
  const query = $<HTMLInputElement>("filter").value.trim().toLowerCase();
  const button = (path: string, label: string) => {
    const open = el("button", { "data-path": path, title: path, "aria-current": String(path === editor.active?.path), click: () => void guard(() => editor.open(path)) }, label);
    const more = el("button", { class: "more", title: "Rename or delete", "aria-label": `Rename or delete ${path}` }, "⋯");
    more.onclick = () => {
      const { left, bottom } = more.getBoundingClientRect();
      openFileMenu(path, left, bottom);
    };
    const menu = (event: MouseEvent) => {
      event.preventDefault();
      openFileMenu(path, event.clientX, event.clientY);
    };
    return el("div", { class: "file", contextmenu: menu }, open, more);
  };
  const tree = $("tree");
  if (query) {
    const found = files.filter((f) => f.toLowerCase().includes(query)).slice(0, 200);
    tree.replaceChildren(...(found.length ? found.map((f) => button(f, f)) : [el("p", {}, "No files match.")]));
    return;
  }
  tree.replaceChildren();
  const folders = new Map<string, HTMLElement>([["", tree]]);
  const folder = (path: string): HTMLElement => {
    const known = folders.get(path);
    if (known) return known;
    const cut = path.lastIndexOf("/");
    const inner = el("div");
    const details = el("details", { open: openFolders.has(path) }, el("summary", {}, path.slice(cut + 1)), inner);
    details.addEventListener("toggle", () => (details.open ? openFolders.add(path) : openFolders.delete(path)));
    folder(cut < 0 ? "" : path.slice(0, cut)).append(details);
    folders.set(path, inner);
    return inner;
  };
  for (const path of files) {
    const cut = path.lastIndexOf("/");
    folder(cut < 0 ? "" : path.slice(0, cut)).append(button(path, path.slice(cut + 1)));
  }
  if (!files.length) tree.append(el("p", {}, "No files yet. Use + to make one."));
  if (moreFiles) tree.append(el("p", {}, "This folder has more files than are listed."));
}

async function connect() {
  const done = await ask(
    `Connect to ${service().name}`,
    [
      el("p", {}, service().keyHelp),
      el("label", {}, "API key", el("input", { name: "key", type: "password", autocomplete: "off", required: true })),
      el("p", {}, KEY_NOTE),
    ],
    "Connect",
    async (form) => void (await api("key", { key: form.get("key") })),
  );
  if (done) note("Key added. Send your message again.");
}

async function openSettings() {
  const select = (name: string, options: [string, string][], value: string) => {
    const node = el("select", { name }, ...options.map(([v, label]) => el("option", { value: v }, label)));
    node.value = value;
    return node;
  };
  await ask(
    "Settings",
    [
      el("label", {}, "Model", select("model", Object.entries(MODELS), state.model)),
      el("label", {}, "How hard the AI works", select("effort", [["low", "Low (fastest)"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high (slowest, costs most)"]], state.effort)),
      el("div", { class: "row" }, el("button", { type: "button", class: "quiet", click: () => ($<HTMLDialogElement>("dialog").close(), setTimeout(connect)) }, `Change ${service().name} key`)),
    ],
    "Save",
    async (form) => void (state = await api<AppState>("settings", Object.fromEntries(form))),
  );
}

const folderHost = (): FolderHost => ({
  state,
  save: () => editor.saveAll(),
  opened: async (next) => {
    state = next;
    closeRun();
    editor.closeAll();
    openFolders.clear();
    log.replaceChildren();
    await loadFiles();
    render();
    await openDefault();
  },
  current: () => editor.active && { path: editor.active.path, text: editor.active.state.doc.toString() },
  filesAdded: loadFiles,
});

const gitHubHost = (): GitHubHost => ({
  ...folderHost(),
  get state() {
    return state; // It changes while the dialogs are open.
  },
  update: async (next) => {
    state = next;
    await Promise.all([editor.refresh(), loadFiles()]);
    render();
  },
  say: (...content) => void add(el("div", { class: "step" }, ...content)),
});

let menuPath = "";
function openFileMenu(path: string, x: number, y: number) {
  const menu = $("file-menu");
  menuPath = path;
  menu.showPopover();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
  $("rename-file").focus();
}

/** Tidies a file name the user typed. */
function typedPath(form: FormData) {
  const parts = String(form.get("path")).trim().split(/[\\/]+/).filter((part) => part && part !== ".");
  if (!parts.length) throw new Error("Give the file a name.");
  if (parts.includes("..")) throw new Error('Names can\'t include "..".');
  return parts.join("/");
}

async function renameFile(path: string) {
  const input = el("input", { name: "path", required: true, value: path, spellcheck: "false", autocomplete: "off" });
  const done = ask("Rename file", [el("label", {}, "New name", input), el("p", {}, "To move it, put a folder in front, such as src/hello.js.")], "Rename", async (form) => {
    const to = typedPath(form);
    if (to === path) return;
    await editor.rename(path, to);
    await loadFiles();
  });
  // Select the name without its folder or ending, since that is what usually changes.
  const start = path.lastIndexOf("/") + 1;
  const dot = path.lastIndexOf(".");
  input.setSelectionRange(start, dot > start ? dot : path.length);
  await done;
}

async function deleteFile(path: string) {
  await ask("Delete file?", [el("p", {}, `${path} will be deleted for good. You can't undo this.`)], "Delete", async () => {
    await editor.delete(path);
    await loadFiles();
  });
}

async function newFile() {
  await ask("New file", [el("label", {}, "Name", el("input", { name: "path", required: true, placeholder: "src/hello.js", spellcheck: "false" }))], "Create", async (form) => {
    const path = typedPath(form);
    if (files.includes(path)) throw new Error("That file already exists.");
    await api("save", { path, text: "", base: null });
    await loadFiles();
    await editor.open(path);
  });
}

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  void send();
});
message.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void send();
});
$("stop").onclick = () => void guard(() => api("cancel"));
$("fill").onclick = () => editor.active && void oneOff("Filling the gaps", "fill", { path: editor.active.path });
$("run").onclick = () =>
  void guard(async () => {
    const { path } = editor.active!;
    await editor.saveAll();
    await runFile(path);
  });
$("close-run").onclick = closeRun;
$("keep-mine").onclick = () => void guard(() => editor.resolveConflict(true));
$("load-theirs").onclick = () => void guard(() => editor.resolveConflict(false));
$("filter").oninput = renderTree;
$("rename-file").onclick = () => ($("file-menu").hidePopover(), void renameFile(menuPath));
$("delete-file").onclick = () => ($("file-menu").hidePopover(), void deleteFile(menuPath));
$("new-file").onclick = () => void newFile();
$("folder").onclick = () => void openFolder(folderHost());
$("github").onclick = () => void guard(() => openGitHub(gitHubHost()));
$("commit").onclick = () => void guard(() => openCommit(gitHubHost()));
$("settings").onclick = () => void openSettings();
$("new-chat").onclick = () =>
  void guard(async () => {
    await api("newChat");
    log.replaceChildren();
  });
$("modes").addEventListener("change", (event) =>
  void guard(async () => {
    try {
      state = await api<AppState>("mode", { mode: (event.target as HTMLInputElement).value as Mode });
      editor.setAi(state.mode !== "manual");
    } finally {
      render();
    }
  }),
);
window.addEventListener("focus", () => void guard(() => Promise.all([editor.refresh(), loadFiles()])));
window.addEventListener("beforeunload", (event) => {
  if (editor.tabs.some((tab) => editor.unsaved(tab))) event.preventDefault();
});

void guard(async () => {
  state = await api<AppState>("state");
  editor.setAi(state.mode !== "manual");
  render();
  await loadFiles();
  await openDefault();
  startAutoCommit(gitHubHost());
  startAccounts(gitHubHost());
});
