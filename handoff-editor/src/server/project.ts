import { lstat, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { blockedPath, decode, encode, Files, Loaded, MAX_BYTES, MAX_FILES, mustMatch, notFound, SKIP, taken, tooBig, UserError } from "../core/files";
import { resolveInProject } from "../core/paths";

/** A folder on this computer. The files' own line endings are kept on disk. */
export class Project implements Files {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly root: string) {}

  async list(): Promise<{ files: string[]; more: boolean }> {
    const files: string[] = [];
    const visit = async (dir: string): Promise<void> => {
      const entries = await readdir(path.join(this.root, dir), { withFileTypes: true }).catch(() => []);
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (files.length > MAX_FILES) return;
        const name = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!SKIP.has(entry.name)) await visit(name);
        } else if (entry.isFile()) files.push(name);
      }
    };
    await visit("");
    return { files: files.slice(0, MAX_FILES), more: files.length > MAX_FILES };
  }

  async resolve(file: string, forUser = false) {
    return resolveInProject(this.root, file, forUser);
  }

  async read(file: string, forUser = false): Promise<string | undefined> {
    return (await this.load(await this.resolve(file, forUser), file))?.text;
  }

  async write(file: string, text: string, base: string | undefined, forUser = false): Promise<void> {
    const target = await this.resolve(file, forUser);
    await this.exclusive(async () => {
      const current = await this.load(target, file);
      mustMatch(file, current, base);
      if (!current) await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, encode(text, current), "utf8");
    });
  }

  async remove(file: string, base: string): Promise<void> {
    const target = await this.resolve(file);
    await this.exclusive(async () => {
      mustMatch(file, await this.load(target, file), base);
      await unlink(target);
    });
  }

  async rename(from: string, to: string): Promise<void> {
    const source = await this.resolve(from, true);
    const target = await this.resolve(to, true);
    if (source === target) return;
    await this.exclusive(async () => {
      const info = await this.fileInfo(source, from);
      const there = await lstat(target).catch(ifMissing);
      // Where capitals don't count, a.js and A.js are the same file, and changing them is fine.
      const same = there?.ino === info.ino && there.dev === info.dev && source.toLowerCase() === target.toLowerCase();
      if (there && !same) throw taken(to);
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await rename(source, target);
      } catch (error) {
        throw friendly(error, from);
      }
    });
  }

  async delete(file: string): Promise<void> {
    const target = await this.resolve(file, true);
    await this.exclusive(async () => {
      await this.fileInfo(target, file);
      await unlink(target).catch((error) => {
        throw friendly(error, file);
      });
    });
  }

  private async fileInfo(target: string, name: string) {
    const info = await lstat(target).catch(ifMissing);
    if (!info) throw notFound(name);
    if (info.isDirectory()) throw new UserError(`${name} is a folder.`);
    return info;
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async load(target: string, name: string): Promise<Loaded | undefined> {
    const info = await stat(target).catch(ifMissing);
    if (!info) return undefined;
    if (!info.isFile()) throw new UserError(`${name} is a folder.`);
    if (info.size > MAX_BYTES) throw tooBig(name);
    return decode(await readFile(target), name);
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";

function ifMissing(error: unknown): undefined {
  if (!["ENOENT", "ENOTDIR"].includes(codeOf(error))) throw error;
}

function friendly(error: unknown, name: string): unknown {
  if (["EEXIST", "ENOTDIR"].includes(codeOf(error))) return blockedPath();
  if (["EPERM", "EACCES", "EBUSY"].includes(codeOf(error))) return new UserError(`${name} is protected, or another program is using it.`);
  return error;
}
