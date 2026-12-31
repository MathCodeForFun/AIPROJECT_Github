import { z } from "zod";
import { Files, UserError } from "../core/files";
import { GapError } from "../core/gaps";
import { Drafts, GitHub, GitHubFiles } from "../core/github";
import { PathError } from "../core/secrets";
import { AppState, ChatEvent, DEFAULT_MODEL, MODELS, Model, Service, serviceOf } from "../shared";
import { Ai, AiError } from "./ai";
import { Chat, Commands } from "./chat";

const file = z.string().min(1);
const mode = z.enum(["manual", "assist", "auto"]);

const bodies = {
  state: z.object({}),
  files: z.object({}),
  read: z.object({ path: file }),
  save: z.object({ path: file, text: z.string(), base: z.string().nullable() }),
  rename: z.object({ from: file, to: file }),
  delete: z.object({ path: file }),
  mode: z.object({ mode }),
  settings: z.object({ model: z.enum(Object.keys(MODELS) as [Model, ...Model[]]), effort: z.enum(["low", "medium", "high", "xhigh"]) }),
  key: z.object({ key: z.string().trim().min(1) }),
  chat: z.object({
    text: z.string().trim().min(1),
    selection: z.object({ path: file, from: z.number(), to: z.number(), text: z.string() }).optional(),
  }),
  newChat: z.object({}),
  cancel: z.object({}),
  approve: z.object({ id: z.string(), answer: z.enum(["once", "all", "no"]) }),
  decide: z.object({ id: z.number(), hunks: z.array(z.number()).optional(), accept: z.boolean() }),
  undo: z.object({}),
  fill: z.object({ path: file, line: z.number().optional() }),
  finish: z.object({
    path: file,
    examples: z.array(z.object({ before: z.string(), after: z.string() })),
    lines: z.array(z.object({ line: z.number(), text: z.string() })),
  }),
  githubSignIn: z.object({}),
  githubCheck: z.object({}),
  githubSignOut: z.object({}),
  githubRepos: z.object({}),
  githubOpen: z.object({ repo: z.string(), branch: z.string().trim() }),
  githubChanges: z.object({}),
  githubCommit: z.object({ message: z.string().trim().min(1), branch: z.string().trim().min(1) }),
  githubBackUp: z.object({ now: z.boolean() }),
  githubDiscard: z.object({}),
};
export type Route = keyof typeof bodies;
export const isRoute = (name: string): name is Route => Object.hasOwn(bodies, name);

export interface Place {
  /** What to show as the project's location. */
  root: string;
  files: Files;
  /** The id of the project, if it's kept in someone's account. */
  project?: string;
  /** Left out where commands can't run, such as on a website. */
  commands?: Commands;
}

/** One person's open project, settings and chat. The local server and the website both sit on top of this. */
export class Session {
  private readonly settings: Omit<AppState, "root" | "github"> = { mode: "assist", model: DEFAULT_MODEL, effort: "medium" };
  private readonly keys: Partial<Record<Service, string>> = {};
  private chat: Chat;
  private busy: AbortController | undefined;
  private readonly ai: Ai;
  private readonly github: GitHub;

  constructor(private place: Place, inBrowser = false, private readonly drafts?: Drafts, githubClientId?: string) {
    this.github = new GitHub(inBrowser, githubClientId);
    this.ai = new Ai((service) => this.keys[service], () => this.state, inBrowser);
    this.chat = this.freshChat();
  }

  get state(): AppState {
    const { root, files, project } = this.place;
    const open = files instanceof GitHubFiles ? { repo: files.repo, branch: files.branch } : {};
    return { ...this.settings, root, project, github: { user: this.github.user, ...open } };
  }

  private repo(): GitHubFiles {
    if (!(this.place.files instanceof GitHubFiles)) throw new UserError("Open a GitHub repository first.");
    return this.place.files;
  }

  private freshChat() {
    return new Chat(this.place.files, this.ai, this.place.commands);
  }

  open(place: Place): AppState {
    this.mustBeIdle();
    this.place = place;
    this.chat = this.freshChat();
    return this.state;
  }

  /** Does one thing for the page. `gone` stops AI work if the page goes away. */
  async run(route: Route, input: unknown, emit: (event: ChatEvent) => void, gone?: AbortSignal): Promise<unknown> {
    const parsed = bodies[route].safeParse(input);
    if (!parsed.success) throw new UserError(z.prettifyError(parsed.error));
    const body = parsed.data as any;
    switch (route) {
      case "state":
        return this.state;
      case "files":
        return this.place.files.list();
      case "read": {
        const text = await this.place.files.read(body.path, true);
        if (text === undefined) throw new UserError(`${body.path} doesn't exist.`, 404);
        return { text };
      }
      case "save":
        return this.place.files.write(body.path, body.text, body.base ?? undefined, true);
      case "rename":
        this.mustBeIdle(); // The AI may be partway through this file.
        await this.place.files.rename(body.from, body.to);
        return this.chat.renamed(body.from, body.to);
      case "delete":
        this.mustBeIdle();
        return this.place.files.delete(body.path);
      case "mode":
        // Changing mode stops whatever the AI is doing in the old one.
        if (body.mode !== this.state.mode) this.busy?.abort();
        this.settings.mode = body.mode;
        return this.state;
      case "settings":
        this.mustBeIdle();
        Object.assign(this.settings, body);
        return this.state;
      case "key":
        // The key is for whichever service runs the chosen model.
        this.keys[serviceOf(this.state.model)] = body.key;
        return;
      case "newChat":
        this.mustBeIdle();
        this.chat = this.freshChat();
        return;
      case "cancel":
        this.busy?.abort();
        return;
      case "approve":
        return this.chat.approve(body.id, body.answer);
      case "decide":
        return this.chat.decide(body.id, body.hunks, body.accept);
      case "undo":
        this.mustBeIdle();
        return this.chat.undoAuto();
      case "fill":
        return this.work((signal) => this.chat.fill(body.path, body.line, this.state.mode, signal), gone);
      case "finish":
        return this.work((signal) => this.chat.finish(body, this.state.mode, signal), gone);
      case "chat":
        return this.talk(body, emit, gone);
      case "githubSignIn":
        return this.github.signIn();
      case "githubCheck":
        return { wait: await this.github.check(), state: this.state };
      case "githubSignOut":
        this.github.signOut();
        return this.state;
      case "githubRepos":
        return this.github.repos();
      case "githubOpen": {
        this.mustBeIdle();
        const files = await GitHubFiles.open(this.github, body.repo, body.branch, this.drafts);
        return this.open({ root: files.repo, files });
      }
      case "githubChanges":
        return this.repo().changed();
      case "githubCommit":
        this.mustBeIdle();
        return { ...(await this.repo().commit(body.message, body.branch)), state: this.state };
      case "githubBackUp":
        if (this.busy && !body.now) return { leftOut: [] }; // The AI is partway through. The page asks again soon.
        return this.repo().backUp(body.now);
      case "githubDiscard":
        this.mustBeIdle();
        await this.repo().discard();
        return this.state;
    }
  }

  private async talk({ text, selection }: z.infer<typeof bodies.chat>, emit: (event: ChatEvent) => void, gone?: AbortSignal) {
    const changed = new Set<string>();
    const watch = (event: ChatEvent) => {
      if (event.type === "file") changed.add(event.path);
      emit(event);
    };
    await this.work(async (signal) => {
      try {
        await this.chat.send(text, selection, this.state.mode, signal, watch);
      } catch (error) {
        const { message, needsKey } = describe(error);
        emit({ type: "error", message: signal.aborted ? "Stopped." : message, needsKey, changed: [...changed] });
      }
    }, gone);
  }

  /** Runs one AI job at a time. */
  private async work<T>(job: (signal: AbortSignal) => Promise<T>, gone?: AbortSignal): Promise<T> {
    if (this.state.mode === "manual") throw new UserError("Manual mode is on, so the AI is off.", 409);
    this.mustBeIdle();
    const controller = (this.busy = new AbortController());
    const stop = () => controller.abort();
    gone?.addEventListener("abort", stop);
    try {
      return await job(controller.signal);
    } catch (error) {
      throw controller.signal.aborted ? new UserError("Stopped.", 499) : error;
    } finally {
      gone?.removeEventListener("abort", stop);
      this.busy = undefined;
    }
  }

  private mustBeIdle() {
    if (this.busy) throw new UserError("The AI is still working. Stop it or wait for it to finish.", 409);
  }
}

export function describe(error: unknown): { status: number; message: string; needsKey: boolean } {
  const message = error instanceof Error ? error.message : String(error);
  const status = error instanceof UserError ? error.status : error instanceof AiError ? 502 : error instanceof PathError || error instanceof GapError ? 400 : 500;
  return { status, message, needsKey: error instanceof AiError && error.needsKey };
}
