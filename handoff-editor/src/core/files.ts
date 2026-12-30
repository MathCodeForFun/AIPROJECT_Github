import { normalizeEol } from "./diff";
import { isSecretFile } from "./secrets";

/** A problem to show to the user (or the AI) as it is. */
export class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** An open project, wherever its files are kept. `forUser` lets the person open their own secret files. The AI never gets that. */
export interface Files {
  list(): Promise<{ files: string[]; more: boolean }>;
  /** Throws if the AI (or the user) may not use this path. */
  resolve(file: string, forUser?: boolean): Promise<string>;
  /** Returns undefined if the file doesn't exist. */
  read(file: string, forUser?: boolean): Promise<string | undefined>;
  /** Saves only if the file still holds `base`, so nobody's edits are overwritten by accident. */
  write(file: string, text: string, base: string | undefined, forUser?: boolean): Promise<void>;
  remove(file: string, base: string): Promise<void>;
  /** For the user only, and for any kind of file. Never replaces another file. */
  rename(from: string, to: string): Promise<void>;
  /** For the user only, and for any kind of file. */
  delete(file: string): Promise<void>;
}

export const SKIP = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", "out", "target", ".next"]);
export const MAX_FILES = 5000;
export const MAX_BYTES = 2_000_000;

/** A file's text, which always uses \n here, and what it takes to write it back the way it was. */
export interface Loaded {
  text: string;
  eol: string;
  bom: string;
}

export function decode(bytes: Uint8Array, name: string): Loaded {
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new UserError(`${name} isn't a UTF-8 text file, so it can't be edited here.`);
  }
  if (raw.includes("\0")) throw new UserError(`${name} isn't a text file.`);
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  return { text: normalizeEol(raw.slice(bom.length)), eol: raw.includes("\r\n") ? "\r\n" : "\n", bom };
}

export function encode(text: string, like: Loaded | undefined): string {
  const { eol, bom } = like ?? { eol: "\n", bom: "" };
  return bom + normalizeEol(text).replace(/\n/g, eol);
}

export function mustMatch(name: string, current: Loaded | undefined, base: string | undefined) {
  if (current?.text !== (base === undefined ? undefined : normalizeEol(base))) throw new UserError(`${name} changed on disk in the meantime.`, 409);
}

export const notFound = (name: string) => new UserError(`${name} doesn't exist.`, 404);
export const taken = (name: string) => new UserError(`${name} already exists.`, 409);
export const blockedPath = () => new UserError("Part of that path is already a file.");
export const tooBig = (name: string) => new UserError(`${name} is too big to open here (over 2 MB).`);

export async function search(project: Files, query: string, limit: number): Promise<string[]> {
  const found: string[] = [];
  for (const file of (await project.list()).files) {
    if (isSecretFile(file)) continue;
    const text = await project.read(file).catch(() => undefined);
    if (!text?.includes(query)) continue;
    for (const [i, line] of text.split("\n").entries()) {
      if (!line.includes(query)) continue;
      found.push(`${file}:${i + 1}: ${line.trim().slice(0, 300)}`);
      if (found.length >= limit) return found;
    }
  }
  return found;
}
