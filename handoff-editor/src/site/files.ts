import { decode, MAX_BYTES, MAX_FILES, notFound, SKIP, taken, tooBig, UserError } from "../core/files";
import { mustFit, sortFiles, Store } from "../core/store";

const PREFIX = "handoff:file:";

/** Files kept in this browser. They never leave it unless the AI reads them. */
export class BrowserFiles extends Store {
  constructor(private readonly storage: Storage) {
    super();
  }

  async list() {
    const files: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i)!;
      if (key.startsWith(PREFIX)) files.push(key.slice(PREFIX.length));
    }
    return { files: sortFiles(files), more: false };
  }

  protected async load(path: string) {
    const raw = this.storage.getItem(PREFIX + path);
    return raw === null ? undefined : { text: raw, eol: "\n", bom: "" };
  }

  protected async store(path: string, content: string) {
    mustFit((await this.list()).files, path);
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
export class PickedFolder extends Store {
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
