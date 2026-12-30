import { blockedPath, decode, encode, Files, Loaded, MAX_BYTES, MAX_FILES, mustMatch, notFound, SKIP, taken, tooBig, UserError } from "../core/files";
import { isSecretFile, PathError } from "../core/secrets";

/** Cleans up a path, and refuses anything outside the project. */
export function clean(file: string, forUser: boolean): string {
  if (/^([\\/]|[a-z]:)/i.test(file)) throw new PathError(`${file} is outside the project folder.`);
  const parts = file.split(/[\\/]+/).filter((p) => p && p !== ".");
  if (parts.includes("..")) throw new PathError(`${file} is outside the project folder.`);
  if (!parts.length) throw new PathError("Give the file a name.");
  if (parts.some((p) => p.toLowerCase() === ".git")) throw new PathError("Files inside .git can't be opened here.");
  const path = parts.join("/");
  if (!forUser && isSecretFile(path)) throw new PathError(`${file} may hold secrets, so the AI can't open it.`);
  return path;
}

abstract class Base implements Files {
  private queue: Promise<unknown> = Promise.resolve();

  abstract list(): Promise<{ files: string[]; more: boolean }>;
  protected abstract load(path: string): Promise<Loaded | undefined>;
  protected abstract store(path: string, content: string): Promise<void>;
  protected abstract erase(path: string): Promise<void>;
  protected abstract move(from: string, to: string): Promise<void>;

  async resolve(file: string, forUser = false) {
    return clean(file, forUser);
  }

  async read(file: string, forUser = false) {
    return (await this.load(clean(file, forUser)))?.text;
  }

  async write(file: string, text: string, base: string | undefined, forUser = false) {
    const path = clean(file, forUser);
    await this.exclusive(async () => {
      const current = await this.load(path);
      mustMatch(file, current, base);
      await this.store(path, encode(text, current));
    });
  }

  async remove(file: string, base: string) {
    const path = clean(file, false);
    await this.exclusive(async () => {
      mustMatch(file, await this.load(path), base);
      await this.erase(path);
    });
  }

  async rename(from: string, to: string) {
    const [source, target] = [clean(from, true), clean(to, true)];
    if (source === target) return;
    if (target.startsWith(`${source}/`)) throw blockedPath();
    await this.exclusive(() => this.move(source, target));
  }

  async delete(file: string) {
    const path = clean(file, true);
    await this.exclusive(() => this.erase(path));
  }

  private exclusive(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const PREFIX = "handoff:file:";

/** Files kept in this browser. They never leave it unless the AI reads them. */
export class BrowserFiles extends Base {
  constructor(private readonly storage: Storage) {
    super();
  }

  async list() {
    const files: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i)!;
      if (key.startsWith(PREFIX)) files.push(key.slice(PREFIX.length));
    }
    // Folders first, then names, the same as on disk.
    const rank = (file: string) => file.split("/").map((part, i, all) => (i < all.length - 1 ? "0" : "1") + part.toLowerCase());
    files.sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      const i = x.findIndex((part, n) => part !== y[n]);
      return i < 0 ? 0 : (x[i] ?? "").localeCompare(y[i] ?? "");
    });
    return { files, more: false };
  }

  protected async load(path: string) {
    const raw = this.storage.getItem(PREFIX + path);
    return raw === null ? undefined : { text: raw, eol: "\n", bom: "" };
  }

  protected async store(path: string, content: string) {
    const names = (await this.list()).files;
    if (names.some((f) => f.startsWith(`${path}/`))) throw new UserError(`${path} is a folder.`);
    if (names.some((f) => path.startsWith(`${f}/`))) throw blockedPath();
    try {
      this.storage.setItem(PREFIX + path, content);
    } catch {
      throw new UserError("This browser's storage is full or turned off. Download your work, or open a folder instead.");
    }
  }

  protected async erase(path: string) {
    if (this.storage.getItem(PREFIX + path) === null) throw notFound(path);
    this.storage.removeItem(PREFIX + path);
  }

  protected async move(from: string, to: string) {
    const text = this.storage.getItem(PREFIX + from);
    if (text === null) throw notFound(from);
    if (this.storage.getItem(PREFIX + to) !== null) throw taken(to);
    await this.store(to, text);
    this.storage.removeItem(PREFIX + from);
  }
}

/** A real folder that the user picked in Chrome or Edge. */
export class PickedFolder extends Base {
  constructor(private readonly root: FileSystemDirectoryHandle) {
    super();
  }

  async list() {
    const files: string[] = [];
    const visit = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      const entries: FileSystemHandle[] = [];
      for await (const entry of dir.values()) entries.push(entry);
      entries.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (files.length > MAX_FILES) return;
        if (entry.kind === "file") files.push(prefix + entry.name);
        else if (!SKIP.has(entry.name)) await visit(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`).catch(() => undefined);
      }
    };
    await visit(this.root, "");
    return { files: files.slice(0, MAX_FILES), more: files.length > MAX_FILES };
  }

  private async parent(path: string, create: boolean) {
    const parts = path.split("/");
    const name = parts.pop()!;
    let dir = this.root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
    return { dir, name };
  }

  protected async load(path: string) {
    let file: File;
    try {
      const { dir, name } = await this.parent(path, false);
      file = await (await dir.getFileHandle(name)).getFile();
    } catch (error) {
      if (named(error, "NotFoundError")) return undefined;
      throw friendly(error, path);
    }
    if (file.size > MAX_BYTES) throw tooBig(path);
    return decode(new Uint8Array(await file.arrayBuffer()), path);
  }

  protected async store(path: string, content: string) {
    try {
      const { dir, name } = await this.parent(path, true);
      const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await out.write(content);
      await out.close();
    } catch (error) {
      throw friendly(error, path);
    }
  }

  protected async erase(path: string) {
    try {
      const { dir, name } = await this.parent(path, false);
      await dir.getFileHandle(name); // Refuses folders, which removeEntry could delete.
      await dir.removeEntry(name);
    } catch (error) {
      throw named(error, "NotFoundError") ? notFound(path) : friendly(error, path);
    }
  }

  /** Browsers can't reliably rename a file in a real folder, so this copies it and then deletes the old one. */
  protected async move(from: string, to: string) {
    let source: File;
    try {
      const { dir, name } = await this.parent(from, false);
      source = await (await dir.getFileHandle(name)).getFile();
    } catch (error) {
      throw named(error, "NotFoundError") ? notFound(from) : friendly(error, from);
    }
    if (await this.exists(to)) {
      if (from.toLowerCase() === to.toLowerCase()) throw new UserError("The browser can't change only the capital letters in a name. Use a different name first, then rename it again.");
      throw taken(to);
    }
    const { dir, name } = await this.parent(to, true).catch((error) => {
      throw friendly(error, to);
    });
    try {
      const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await out.write(source);
      await out.close();
    } catch (error) {
      await dir.removeEntry(name).catch(() => undefined); // Don't leave half a copy. The original is untouched.
      throw friendly(error, to);
    }
    await this.erase(from);
  }

  private async exists(path: string) {
    try {
      const { dir, name } = await this.parent(path, false);
      await dir.getFileHandle(name);
      return true;
    } catch (error) {
      if (named(error, "NotFoundError")) return false;
      if (named(error, "TypeMismatchError")) throw new UserError(`${path} is a folder, or part of that path is already a file.`);
      throw friendly(error, path);
    }
  }
}

const named = (error: unknown, name: string) => error instanceof Error && error.name === name;

function friendly(error: unknown, path: string): unknown {
  if (named(error, "NotAllowedError")) return new UserError("The browser no longer lets this page use that folder. Open the folder again.");
  if (named(error, "TypeMismatchError")) return new UserError(`${path} is a folder.`);
  return error;
}
