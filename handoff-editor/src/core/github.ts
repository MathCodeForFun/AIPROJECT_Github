import { GITHUB_CLIENT_ID } from "../shared";
import type { GitHubChange, GitHubCode, GitHubRepo } from "../shared";
import { decode, encode, Loaded, MAX_BYTES, MAX_FILES, notFound, taken, tooBig, UserError } from "./files";
import { mustFit, sortFiles, Store } from "./store";

const API = "https://api.github.com";
/** GitHub's sign-in pages don't answer other websites, so the site passes these two requests on (see esbuild.mjs). */
const DIRECT = { device: "https://github.com/login/device/code", token: "https://github.com/login/oauth/access_token" };
const THROUGH_SITE = { device: "/github/device", token: "/github/token" };

// Not 404 or 409, which mean something else to the editor.
const problem = (message: string) => new UserError(message, 502);

/** One person's GitHub sign-in. The token stays in memory. */
export class GitHub {
  user: string | undefined;
  private token: string | undefined;
  private waiting: string | undefined;
  private readonly urls: typeof DIRECT;

  constructor(inBrowser: boolean, private readonly clientId = GITHUB_CLIENT_ID) {
    this.urls = inBrowser ? THROUGH_SITE : DIRECT;
  }

  /** Gets a short code for the user to type in on github.com. */
  async signIn(): Promise<GitHubCode> {
    if (!this.clientId) throw new UserError('GitHub sign-in isn\'t set up yet. The README explains how, under "Set up GitHub sign-in".');
    this.waiting = undefined;
    const answer = await this.ask(this.urls.device, { client_id: this.clientId, scope: "repo" });
    if (!answer.device_code) throw problem(signInProblem(answer));
    this.waiting = answer.device_code;
    return { code: answer.user_code, interval: answer.interval ?? 5 };
  }

  /** Looks once whether the user has entered the code. Otherwise returns how many seconds to wait before looking again. */
  async check(): Promise<number | undefined> {
    const code = this.waiting;
    if (!code) throw new UserError("Start signing in again.");
    const answer = await this.ask(this.urls.token, { client_id: this.clientId, device_code: code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
    if (answer.error === "authorization_pending") return answer.interval ?? 5;
    if (answer.error === "slow_down") return answer.interval ?? 10;
    if (this.waiting !== code) throw new UserError("Start signing in again.");
    this.waiting = undefined;
    if (!answer.access_token) throw problem(signInProblem(answer));
    this.token = answer.access_token;
    this.user = (await this.call("GET", "/user")).login;
    return undefined;
  }

  signOut() {
    this.token = this.user = this.waiting = undefined;
  }

  /** The repositories this person can change, most recently used first. */
  async repos(): Promise<GitHubRepo[]> {
    const found: any[] = [];
    for (let page = 1; page <= 5; page++) {
      const some = await this.call("GET", `/user/repos?sort=pushed&per_page=100&page=${page}`);
      found.push(...some);
      if (some.length < 100) break;
    }
    return found.filter((r) => r.permissions?.push && !r.archived).map((r) => ({ name: r.full_name, private: r.private }));
  }

  private async ask(url: string, body: Record<string, string>): Promise<any> {
    const response = await fetch(url, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() }).catch(() => {
      throw problem("Couldn't reach GitHub. Check your internet connection.");
    });
    const answer = await response.json().catch(() => undefined);
    if (!answer) throw problem(`GitHub sign-in isn't available here (${response.status}). On a website, it needs a host that follows the _redirects file, such as Netlify.`);
    return answer;
  }

  async call(method: string, path: string, body?: unknown, explain: Record<number, string> = {}): Promise<any> {
    if (!this.token) throw problem("Sign in to GitHub first. Your changes are still here.");
    const response = await fetch(API + path, {
      method,
      cache: "no-store", // GitHub lets browsers reuse answers for a minute, which would hide new commits.
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${this.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw problem("Couldn't reach GitHub. Check your internet connection.");
    });
    const answer = await response.json().catch(() => undefined);
    if (response.ok) return answer;
    if (response.status === 401) {
      this.signOut();
      throw problem("Your GitHub sign-in has ended. Sign in again to carry on. Your changes are still here.");
    }
    if (explain[response.status]) throw problem(explain[response.status]);
    if (response.headers.get("x-ratelimit-remaining") === "0") throw problem("GitHub's hourly limit is used up. Try again later.");
    throw problem(`GitHub said: ${answer?.message ?? `error ${response.status}`}`);
  }
}

function signInProblem({ error, error_description }: { error?: string; error_description?: string }): string {
  if (error === "expired_token") return "That code ran out. Start signing in again.";
  if (error === "access_denied") return "Sign-in was cancelled on GitHub.";
  if (error === "device_flow_disabled") return 'Turn on "Enable Device Flow" in the GitHub OAuth app\'s settings.';
  return `GitHub sign-in didn't work. ${error_description ?? error ?? ""}`.trim();
}

/** Somewhere to keep changes that aren't committed yet. */
export type Drafts = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface Entry {
  sha: string;
  mode: string;
  size: number;
}

/** The repository as it was at one commit. */
interface Snapshot {
  commit: string;
  tree: string;
  files: Map<string, Entry>;
  /** Links and linked repositories, which can't be edited here. */
  other: Set<string>;
}

/** What the user did to a file since the snapshot: new text, a file moved here as it was, or a deletion. */
type Change = { base?: string } & ({ kind: "text"; text: string; mode: string } | ({ kind: "moved" } & Entry) | { kind: "deleted" });

/** A repository on GitHub. Changes are kept as drafts until the user commits them. */
export class GitHubFiles extends Store {
  private changes = new Map<string, Change>();
  private readonly blobs = new Map<string, Loaded>();

  private constructor(private readonly github: GitHub, readonly repo: string, public branch: string, private at: Snapshot, private readonly drafts?: Drafts) {
    super();
  }

  static async open(github: GitHub, repo: string, wanted: string, drafts?: Drafts): Promise<GitHubFiles> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new UserError("That isn't a repository name.");
    const info = await github.call("GET", `/repos/${repo}`, undefined, { 404: `${repo} wasn't found.` });
    const branch = wanted || info.default_branch;
    const saved = JSON.parse(drafts?.getItem(draftKey(info.full_name, branch)) ?? "null") as { commit: string; changes: [string, Change][] } | null;
    // Drafts go on from the commit they were made on, so newer changes on GitHub are noticed later.
    const files = new GitHubFiles(github, info.full_name, branch, await snapshot(github, info.full_name, saved?.commit ?? (await head(github, info.full_name, branch))), drafts);
    if (saved) files.changes = new Map(saved.changes);
    return files;
  }

  async list() {
    const files = this.names();
    return { files: files.slice(0, MAX_FILES), more: files.length > MAX_FILES };
  }

  private names() {
    const names = new Set(this.at.files.keys());
    for (const [path, change] of this.changes) change.kind === "deleted" ? names.delete(path) : names.add(path);
    return sortFiles([...names]);
  }

  changed(): GitHubChange[] {
    return [...this.changes].map(([path, change]) => ({ path, what: change.kind === "deleted" ? ("deleted" as const) : change.base ? ("edited" as const) : ("new" as const) })).sort((a, b) => a.path.localeCompare(b.path));
  }

  protected async load(path: string): Promise<Loaded | undefined> {
    if (this.at.other.has(path)) throw new UserError(`${path} is a link, so it can't be edited here.`);
    const change = this.changes.get(path);
    if (change?.kind === "deleted") return undefined;
    if (change?.kind === "text") return decode(new TextEncoder().encode(change.text), path);
    const entry = change ?? this.at.files.get(path);
    return entry && this.blob(entry, path);
  }

  private async blob({ sha, size }: Entry, path: string): Promise<Loaded> {
    const known = this.blobs.get(sha);
    if (known) return known;
    if (size > MAX_BYTES) throw tooBig(path);
    const { content } = await this.github.call("GET", `/repos/${this.repo}/git/blobs/${sha}`);
    const loaded = decode(Uint8Array.from(atob(content.replace(/\s/g, "")), (c) => c.charCodeAt(0)), path);
    this.blobs.set(sha, loaded);
    return loaded;
  }

  protected async store(path: string, content: string) {
    mustFit(this.names(), path);
    const entry = this.at.files.get(path);
    const mode = this.modeOf(path);
    const original = entry && this.blobs.get(entry.sha);
    this.change((changes) => {
      if (original && mode === entry.mode && encode(original.text, original) === content) changes.delete(path);
      else changes.set(path, { kind: "text", text: content, mode, base: entry?.sha });
    });
  }

  private modeOf(path: string) {
    const change = this.changes.get(path);
    return (change && change.kind !== "deleted" ? change : this.at.files.get(path))?.mode ?? "100644";
  }

  protected async erase(path: string) {
    if (!this.names().includes(path)) throw notFound(path);
    this.change((changes) => this.mark(changes, path));
  }

  private mark(changes: Map<string, Change>, path: string) {
    const entry = this.at.files.get(path);
    if (entry) changes.set(path, { kind: "deleted", base: entry.sha });
    else changes.delete(path);
  }

  protected async move(from: string, to: string) {
    const names = this.names();
    if (!names.includes(from)) throw notFound(from);
    if (names.includes(to) || this.at.other.has(to)) throw taken(to);
    mustFit(names, to);
    const now = this.changes.get(from);
    const there = this.at.files.get(to);
    this.change((changes) => {
      if (now?.kind === "text") changes.set(to, { ...now, base: there?.sha });
      else {
        const entry = now?.kind === "moved" ? now : this.at.files.get(from)!;
        if (there?.sha === entry.sha && there.mode === entry.mode) changes.delete(to); // Moved back to where it was.
        else changes.set(to, { kind: "moved", sha: entry.sha, mode: entry.mode, size: entry.size, base: there?.sha });
      }
      this.mark(changes, from);
    });
  }

  /** Makes a change and keeps it, or leaves everything as it was. */
  private change(edit: (changes: Map<string, Change>) => void) {
    const next = new Map(this.changes);
    edit(next);
    this.keep(next);
    this.changes = next;
  }

  private keep(changes: Map<string, Change>) {
    const key = draftKey(this.repo, this.branch);
    if (!changes.size) return this.drafts?.removeItem(key);
    try {
      this.drafts?.setItem(key, JSON.stringify({ commit: this.at.commit, changes: [...changes] }));
    } catch {
      throw new UserError("There's no room left to keep this change. Commit what you have first.");
    }
  }

  /** Commits every change to this branch, or to a new one. Never overwrites somebody else's work. */
  commit(message: string, branch: string): Promise<{ url: string }> {
    return this.exclusive(async () => {
      if (!this.changes.size) throw new UserError("There's nothing to commit.");
      const git = `/repos/${this.repo}/git`;
      const isNew = branch !== this.branch;
      let parent = this.at;
      if (!isNew) {
        const latest = await head(this.github, this.repo, branch);
        if (latest !== parent.commit) parent = await snapshot(this.github, this.repo, latest);
        const clashes = [...this.changes].filter(([path, change]) => parent.files.get(path)?.sha !== change.base).map(([path]) => path);
        if (clashes.length) throw new UserError(`Someone also changed ${clashes.join(", ")} on GitHub. To keep both versions, type a new branch name here, then combine them on GitHub.`);
      }
      const tree = [...this.changes].map(([path, change]) => {
        if (change.kind === "deleted") return { path, mode: "100644", type: "blob", sha: null };
        return { path, mode: change.mode, type: "blob", ...(change.kind === "text" ? { content: change.text } : { sha: change.sha }) };
      });
      const { sha: treeSha } = await this.github.call("POST", `${git}/trees`, { base_tree: parent.tree, tree }, { 404: "GitHub didn't allow this change. You may not have permission to edit this repository." });
      const commit = await this.github.call("POST", `${git}/commits`, { message, tree: treeSha, parents: [parent.commit] });
      // Read back before the branch moves, so nothing can fail once the commit is in place.
      const next = await snapshot(this.github, this.repo, commit.sha);
      if (isNew) await this.github.call("POST", `${git}/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha }, { 422: `Can't make a branch called ${branch}. It may already exist, or the name may not be allowed.` });
      else await this.github.call("PATCH", `${git}/refs/heads/${inUrl(branch)}`, { sha: commit.sha, force: false }, { 422: `GitHub didn't accept this. ${branch} may be protected, or may have just changed. Try again, or type a new branch name.` });
      this.keep(new Map()); // Under the old branch's name.
      this.changes = new Map();
      this.branch = branch;
      this.at = next;
      return { url: commit.html_url };
    });
  }

  /** Drops every change, and gets the newest version from GitHub. */
  discard(): Promise<void> {
    return this.exclusive(async () => {
      this.at = await snapshot(this.github, this.repo, await head(this.github, this.repo, this.branch));
      this.change((changes) => changes.clear());
    });
  }
}

const draftKey = (repo: string, branch: string) => `handoff:github:${repo}:${branch}`;
const inUrl = (branch: string) => branch.split("/").map(encodeURIComponent).join("/");

async function head(github: GitHub, repo: string, branch: string): Promise<string> {
  const ref = await github.call("GET", `/repos/${repo}/git/ref/heads/${inUrl(branch)}`, undefined, {
    404: `${repo} has no branch called ${branch}.`,
    409: `${repo} is empty. Add a first file on github.com, then open it here.`,
  });
  return ref.object.sha;
}

async function snapshot(github: GitHub, repo: string, commit: string): Promise<Snapshot> {
  const tree = (await github.call("GET", `/repos/${repo}/git/commits/${commit}`)).tree.sha;
  const all = await github.call("GET", `/repos/${repo}/git/trees/${tree}?recursive=1`);
  // With part of the list missing, a new file could replace one that wasn't shown.
  if (all.truncated) throw new UserError(`${repo} has too many files to open here.`);
  const files = new Map<string, Entry>();
  const other = new Set<string>();
  for (const { path, type, mode, sha, size } of all.tree) {
    if (type === "blob" && mode !== "120000") files.set(path, { sha, mode, size: size ?? 0 });
    else if (type !== "tree") other.add(path);
  }
  return { commit, tree, files, other };
}
