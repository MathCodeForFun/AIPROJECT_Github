import { z } from "zod";
import { describe, Route, Session } from "../server/session";
import { AppState, ChatEvent, DEFAULT_FILE, Selection } from "../shared";
import { BrowserFiles, PickedFolder } from "./files";
import { GitHub, GitHubFiles } from "./repository";
import { STARTER } from "./starter";

/** Takes the place of src/web/api.ts on the website. Everything the local server does happens here, in the page. */

z.config({ jitless: true }); // The site's security rules don't allow code made from text.

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly needsKey = false) {
    super(message);
  }
}

export const KEY_NOTE = "The key is sent only to the service it belongs to. This page keeps it in memory and forgets it when you reload or close the page.";

const browserFiles = { root: "Files in this browser", files: new BrowserFiles(localStorage) };
const session = new Session(browserFiles, true);

// Give visitors something to try, once. "1" marks those who only got the older hello.js.
const SEEN = "handoff:seen";
const ready = (async () => {
  try {
    if (localStorage.getItem(SEEN) === "2") return;
    localStorage.setItem(SEEN, "2");
    await browserFiles.files.write(DEFAULT_FILE, STARTER, undefined, true); // Never replaces a file that's already there.
  } catch {
    // The starter file isn't worth an error.
  }
})();

const toApiError = (error: unknown) => {
  const { message, status, needsKey } = describe(error);
  if (status === 500) console.error(error);
  return new ApiError(message, status, needsKey);
};

async function run(route: Route, body: unknown, emit: (event: ChatEvent) => void = () => {}) {
  await ready;
  try {
    return await session.run(route, body, emit);
  } catch (error) {
    throw toApiError(error);
  }
}

// Copied, so the page never shares objects with the session.
export async function api<T = unknown>(route: Route, body: unknown = {}): Promise<T> {
  return structuredClone((await run(route, body)) ?? {}) as T;
}

/** Sends a message and yields what happens as it happens. */
export async function* chat(text: string, selection?: Selection): AsyncGenerator<ChatEvent> {
  const events: ChatEvent[] = [];
  let wake = () => {};
  let finished = false;
  const work = run("chat", { text, selection }, (event) => {
    events.push(structuredClone(event));
    wake();
  }).finally(() => {
    finished = true;
    wake();
  });
  work.catch(() => undefined); // Reported by the await below.
  for (;;) {
    while (events.length) yield events.shift()!;
    if (finished) break;
    await new Promise<void>((resolve) => (wake = resolve));
  }
  await work;
}

export const canPickFolder = () => "showDirectoryPicker" in window;

/** Opens a real folder. Returns undefined if the user backs out. */
export async function pickFolder(): Promise<AppState | undefined> {
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await (window as unknown as { showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: "readwrite" });
  } catch (error) {
    if ((error as Error).name === "AbortError") return undefined;
    throw error;
  }
  return openPlace({ root: handle.name, files: new PickedFolder(handle) });
}

export const useBrowserFiles = () => openPlace(browserFiles);

function openPlace(place: Parameters<Session["open"]>[0]): AppState {
  try {
    const state = structuredClone(session.open(place));
    repository = place.files instanceof GitHubFiles ? place.files : undefined;
    return state;
  } catch (error) {
    throw toApiError(error);
  }
}

// ---- GitHub repositories ----

export const gitHub = new GitHub();
let repository: GitHubFiles | undefined;
export const currentRepository = () => repository;

export async function openRepository(name: string, branch: string): Promise<AppState> {
  const files = await GitHubFiles.open(gitHub, name, branch, localStorage);
  return openPlace({ root: files.repo, files });
}

/** Commits or discards, but never while the AI is partway through its edits. */
export async function changeRepository<T>(work: (files: GitHubFiles) => Promise<T>): Promise<T> {
  session.mustBeIdle();
  return work(repository!);
}
