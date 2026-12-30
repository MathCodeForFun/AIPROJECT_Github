import { Loaded, MAX_BYTES, MAX_FILES, notFound, taken, tooBig, UserError } from "../core/files";
import { mustFit, sortFiles, Store } from "../core/store";
import type { AccountProject } from "../web/accounts";
import supabase from "./supabase.json";

const PAGE = 1000; // Supabase sends at most this many rows at once.
const COPY_AT_ONCE = 20;

// Not 404 or 409, which mean something else to the editor.
const problem = (message: string) => new UserError(message, 502);
class Duplicate extends Error {}

/** Talks to the database as one person. The database itself decides what they may see (supabase/schema.sql). */
export class Database {
  /** `token` gives nothing once that person is no longer logged in. */
  constructor(private readonly token: () => Promise<string | undefined>) {}

  async call(method: string, query: string, body?: unknown): Promise<any[]> {
    const token = await this.token();
    // Without this check, the database would answer "no files", and open files would seem deleted.
    if (!token) throw problem("You're not logged in any more. Log in again to open or save this project.");
    const response = await fetch(`${supabase.url}/rest/v1/${query}`, {
      method,
      cache: "no-store",
      headers: { apikey: supabase.publishableKey, authorization: `Bearer ${token}`, prefer: "return=representation", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw problem("Couldn't reach your account. Check your internet connection.");
    });
    const answer = await response.json().catch(() => undefined);
    if (response.ok && Array.isArray(answer)) return answer;
    if (answer?.code === "23505") throw new Duplicate();
    if (["PGRST205", "42P01"].includes(answer?.code)) throw problem("The database isn't set up yet. Run supabase/schema.sql in Supabase's SQL Editor.");
    if (response.status === 401) throw problem("Your login has ended. Log in again to open or save this project.");
    throw problem(`Your account couldn't be updated. ${answer?.message ?? `Error ${response.status}.`}`);
  }

  projects(): Promise<AccountProject[]> {
    return this.call("GET", "projects?select=id,name&order=created_at.desc") as Promise<AccountProject[]>;
  }

  /** Makes a project, holding copies of some files if any are given. */
  async create(name: string, files: { path: string; content: string }[] = []): Promise<AccountProject> {
    const [project] = await this.call("POST", "projects?select=id,name", { name });
    try {
      for (let i = 0; i < files.length; i += COPY_AT_ONCE) {
        await this.call("POST", "files?select=path", files.slice(i, i + COPY_AT_ONCE).map((file) => ({ ...file, project_id: project.id })));
      }
    } catch (error) {
      await this.delete(project.id).catch(() => undefined); // Don't leave half a copy.
      throw error;
    }
    return project;
  }

  async delete(id: string): Promise<void> {
    await this.call("DELETE", `projects?id=eq.${id}&select=id`);
  }
}

/** A project kept in someone's account. */
export class ProjectFiles extends Store {
  /** The version of each file that was last read here. */
  private readonly versions = new Map<string, number>();

  constructor(private readonly db: Database, private readonly id: string) {
    super();
  }

  private at(path: string) {
    return `files?project_id=eq.${this.id}&path=eq.${encodeURIComponent(path)}`;
  }

  async list() {
    const files: string[] = [];
    while (files.length <= MAX_FILES) {
      const rows = await this.db.call("GET", `files?project_id=eq.${this.id}&select=path&order=path&limit=${PAGE}&offset=${files.length}`);
      files.push(...rows.map((row) => row.path));
      if (rows.length < PAGE) break;
    }
    return { files: sortFiles(files.slice(0, MAX_FILES)), more: files.length > MAX_FILES };
  }

  protected async load(path: string): Promise<Loaded | undefined> {
    const [row] = await this.db.call("GET", `${this.at(path)}&select=content,version`);
    if (row) this.versions.set(path, row.version);
    else this.versions.delete(path);
    return row && { text: row.content, eol: "\n", bom: "" };
  }

  protected async store(path: string, content: string) {
    if (new TextEncoder().encode(content).length > MAX_BYTES) throw tooBig(path);
    const changed = () => new UserError(`${path} changed in another window in the meantime.`, 409);
    const version = this.versions.get(path);
    if (version !== undefined) {
      const saved = await this.db.call("PATCH", `${this.at(path)}&version=eq.${version}&select=version`, { content, version: version + 1 });
      if (!saved.length) throw changed();
      this.versions.set(path, version + 1);
      return;
    }
    mustFit((await this.list()).files, path);
    await this.db.call("POST", "files?select=path", { project_id: this.id, path, content }).catch((error) => {
      throw error instanceof Duplicate ? changed() : error;
    });
  }

  protected async erase(path: string) {
    const gone = await this.db.call("DELETE", `${this.at(path)}&select=path`);
    if (!gone.length) throw notFound(path);
  }

  protected async move(from: string, to: string) {
    const names = (await this.list()).files;
    if (names.includes(to)) throw taken(to);
    mustFit(names, to);
    const moved = await this.db.call("PATCH", `${this.at(from)}&select=path`, { path: to }).catch((error) => {
      throw error instanceof Duplicate ? taken(to) : error;
    });
    if (!moved.length) throw notFound(from);
  }
}
