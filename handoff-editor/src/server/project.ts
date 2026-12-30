import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { decode, encode, Files, Loaded, MAX_BYTES, MAX_FILES, mustMatch, SKIP, tooBig, UserError } from "../core/files";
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

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async load(target: string, name: string): Promise<Loaded | undefined> {
    let info;
    try {
      info = await stat(target);
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
      throw error;
    }
    if (!info.isFile()) throw new UserError(`${name} is a folder.`);
    if (info.size > MAX_BYTES) throw tooBig(name);
    return decode(await readFile(target), name);
  }
}
