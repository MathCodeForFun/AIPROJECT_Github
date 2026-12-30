import { blockedPath, encode, Files, Loaded, mustMatch, UserError } from "./files";
import { isSecretFile, PathError } from "./secrets";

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

/** What every place that isn't a folder on this computer's own disk has in common. */
export abstract class Store implements Files {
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

  protected exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

/** Sorts folders first, then names, the same as on disk. */
export function sortFiles(files: string[]): string[] {
  const rank = (file: string) => file.split("/").map((part, i, all) => (i < all.length - 1 ? "0" : "1") + part.toLowerCase());
  const ranked = new Map(files.map((file) => [file, rank(file)]));
  return files.sort((a, b) => {
    const [x, y] = [ranked.get(a)!, ranked.get(b)!];
    const i = x.findIndex((part, n) => part !== y[n]);
    return i < 0 ? 0 : (x[i] ?? "").localeCompare(y[i] ?? "");
  });
}

/** Refuses a path that would make something both a file and a folder. */
export function mustFit(names: string[], path: string) {
  if (names.some((f) => f.startsWith(`${path}/`))) throw new UserError(`${path} is a folder.`);
  if (names.some((f) => path.startsWith(`${f}/`))) throw blockedPath();
}
