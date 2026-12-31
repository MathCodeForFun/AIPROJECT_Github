import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Drafts } from "../src/core/github";
import { draftsOnDisk } from "../src/server/drafts";
import { Session } from "../src/server/session";
import { BrowserFiles } from "../src/site/files";

/** Just enough of GitHub: one repository, stored the way git stores it. */
class FakeGitHub {
  readonly blobs = new Map<string, Buffer>();
  readonly trees = new Map<string, Map<string, { mode: string; type: string; sha: string }>>();
  readonly commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  readonly refs = new Map<string, string>();
  readonly calls: string[] = [];
  signIn: object[] = [{ error: "authorization_pending" }, { access_token: "good" }];
  private readonly id = (value: string | Buffer) => createHash("sha1").update(value).digest("hex");

  blob(content: Buffer) {
    const sha = this.id(content);
    this.blobs.set(sha, content);
    return sha;
  }
  tree(entries: Map<string, { mode: string; type: string; sha: string }>) {
    const sha = this.id(JSON.stringify([...entries].sort()));
    this.trees.set(sha, entries);
    return sha;
  }
  commit(tree: string, parents: string[], message: string) {
    const sha = this.id(JSON.stringify([tree, parents, message]));
    this.commits.set(sha, { tree, parents, message });
    return sha;
  }
  /** Somebody else commits on GitHub. */
  push(files: Record<string, string | Buffer>, branch = "main") {
    const parent = this.refs.get(branch);
    const entries = new Map(parent ? this.trees.get(this.commits.get(parent)!.tree) : []);
    for (const [name, content] of Object.entries(files)) entries.set(name, { mode: name.endsWith(".sh") ? "100755" : "100644", type: "blob", sha: this.blob(Buffer.from(content as string)) });
    this.refs.set(branch, this.commit(this.tree(entries), parent ? [parent] : [], "theirs"));
  }
  files(branch = "main") {
    const entries = this.trees.get(this.commits.get(this.refs.get(branch)!)!.tree)!;
    return Object.fromEntries([...entries].filter(([, e]) => e.type === "blob").map(([name, e]) => [name, this.blobs.get(e.sha)!.toString("utf8")]).sort());
  }

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === "https://github.com/login/device/code") return reply({ device_code: "dev", user_code: "ABCD-1234", interval: 5 });
    if (url === "https://github.com/login/oauth/access_token") return reply(this.signIn.shift()!);
    if ((init.headers as Record<string, string>).authorization !== "Bearer good") return reply({ message: "Bad credentials" }, 401);
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    this.calls.push(`${init.method} ${pathname}`);
    if (pathname === "/user") return reply({ login: "someone" });
    const repo = { full_name: "me/site", private: true, default_branch: "main", permissions: { push: true } };
    if (pathname === "/user/repos") return reply([repo, { ...repo, full_name: "me/readonly", permissions: { push: false } }]);
    if (pathname === "/repos/me/site") return reply(repo);
    const [, kind, rest = ""] = /^\/repos\/me\/site\/git\/(\w+)\/?(.*)$/.exec(pathname) ?? [];
    if (init.method === "GET") {
      if (pathname.includes("/git/matching-refs/")) return reply([...this.refs].filter(([name]) => name.startsWith(pathname.split("/heads/")[1])).map(([name, sha]) => ({ ref: `refs/heads/${name}`, object: { sha } })));
      if (kind === "ref") return this.refs.has(rest.slice(6)) ? reply({ object: { sha: this.refs.get(rest.slice(6)) } }) : reply({}, 404);
      if (kind === "commits") return reply({ tree: { sha: this.commits.get(rest)!.tree } });
      if (kind === "trees") return reply({ truncated: false, tree: [...this.trees.get(rest)!].map(([name, e]) => ({ path: name, ...e, size: this.blobs.get(e.sha)?.length })) });
      if (kind === "blobs") return reply({ content: this.blobs.get(rest)!.toString("base64").replace(/(.{20})/g, "$1\n") });
    }
    if (kind === "trees") {
      const entries = new Map(this.trees.get(body.base_tree));
      for (const { path: name, content, sha, ...e } of body.tree) {
        if (sha === null) {
          if (!entries.delete(name)) return reply({ message: "missing" }, 422);
        } else entries.set(name, { ...e, sha: sha ?? this.blob(Buffer.from(content)) });
      }
      return reply({ sha: this.tree(entries) });
    }
    if (kind === "commits") {
      const sha = this.commit(body.tree, body.parents, body.message);
      return reply({ sha, html_url: `https://github.com/me/site/commit/${sha}` });
    }
    if (init.method === "PATCH") {
      const branch = rest.slice(6);
      if (body.force !== false || this.commits.get(body.sha)!.parents[0] !== this.refs.get(branch)) return reply({}, 422);
      this.refs.set(branch, body.sha);
      return reply({});
    }
    const branch = body.ref.slice("refs/heads/".length);
    if (this.refs.has(branch)) return reply({}, 422);
    this.refs.set(branch, body.sha);
    return reply({});
  };
}

const realFetch = globalThis.fetch;
let hub: FakeGitHub;
let drafts: Drafts & { map: Map<string, string> };
beforeEach(() => {
  hub = new FakeGitHub();
  hub.push({ "index.html": "<h1>hi</h1>\r\n", "src/a.js": "a\n", "run.sh": "echo\n", "pic.png": Buffer.from([0xff, 0xfe, 0]) });
  globalThis.fetch = hub.fetch as typeof fetch;
  const map = new Map<string, string>();
  drafts = { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
});
afterEach(() => void (globalThis.fetch = realFetch));

async function start(open = true) {
  const session = new Session({ root: "x", files: new BrowserFiles({ length: 0 } as Storage) }, false, drafts, "client");
  const run = (route: any, body: unknown = {}): Promise<any> => session.run(route, body, () => {});
  if (open) {
    hub.signIn = [{ access_token: "good" }];
    await run("githubSignIn");
    await run("githubCheck");
    await run("githubOpen", { repo: "me/site", branch: "" });
  }
  return run;
}
const save = async (run: Awaited<ReturnType<typeof start>>, file: string, text: string) => run("save", { path: file, text, base: (await run("read", { path: file }).catch(() => ({ text: null }))).text });

test("GitHub: signing in waits for the code, and lists only repositories you can change", async () => {
  const run = await start(false);
  assert.deepEqual(await run("githubSignIn"), { code: "ABCD-1234", interval: 5 });
  assert.equal((await run("githubCheck")).wait, 5);
  const { wait, state } = await run("githubCheck");
  assert.equal(wait, undefined);
  assert.equal(state.github.user, "someone");
  assert.ok(!JSON.stringify(state).includes("good"), "the page never sees the token");
  assert.deepEqual(await run("githubRepos"), [{ name: "me/site", private: true }]);
  assert.equal((await run("githubSignOut")).github.user, undefined);
  await assert.rejects(run("githubRepos"), /Sign in/);
});

test("GitHub: a cancelled sign-in and a missing client ID are explained", async () => {
  const run = await start(false);
  hub.signIn = [{ error: "access_denied" }];
  await run("githubSignIn");
  await assert.rejects(run("githubCheck"), /cancelled/);
  const session = new Session({ root: "x", files: new BrowserFiles({ length: 0 } as Storage) }, false, drafts, "");
  await assert.rejects(session.run("githubSignIn", {}, () => {}), /isn't set up/);
});

test("GitHub: nothing changes there until you commit, and then everything goes in one commit", async () => {
  const run = await start();
  const before = hub.files();
  assert.equal((await run("read", { path: "index.html" })).text, "<h1>hi</h1>\n");
  await save(run, "index.html", "<h1>bye</h1>\n");
  await save(run, "new/b.js", "b\n");
  await run("rename", { from: "pic.png", to: "img/pic.png" });
  await run("rename", { from: "run.sh", to: "go.sh" });
  await run("delete", { path: "src/a.js" });
  assert.deepEqual((await run("files")).files, ["img/pic.png", "new/b.js", "go.sh", "index.html"]);
  assert.deepEqual(hub.files(), before);
  assert.ok(hub.calls.every((c) => c.startsWith("GET")));

  const { url } = await run("githubCommit", { message: "Mine", branch: "main" });
  assert.match(url, /^https:\/\/github\.com\//);
  assert.deepEqual(Object.keys(hub.files()), ["go.sh", "img/pic.png", "index.html", "new/b.js"]);
  assert.equal(hub.files()["index.html"], "<h1>bye</h1>\r\n");
  const tree = hub.trees.get(hub.commits.get(hub.refs.get("main")!)!.tree)!;
  assert.equal(tree.get("go.sh")!.mode, "100755");
  assert.deepEqual([...hub.blobs.get(tree.get("img/pic.png")!.sha)!], [0xff, 0xfe, 0]);
  assert.deepEqual(await run("githubChanges"), []);
  assert.equal(drafts.map.size, 0);
  await assert.rejects(run("githubCommit", { message: "x", branch: "main" }), /nothing to commit/);
});

test("GitHub: putting things back leaves nothing to commit", async () => {
  const run = await start();
  await save(run, "index.html", "x\n");
  await save(run, "index.html", "<h1>hi</h1>\n");
  await run("rename", { from: "src/a.js", to: "c.js" });
  await run("rename", { from: "c.js", to: "src/a.js" });
  await save(run, "temp.js", "x");
  await run("delete", { path: "temp.js" });
  assert.deepEqual(await run("githubChanges"), []);
});

test("GitHub: other people's commits are kept, and clashes go to a new branch", async () => {
  const run = await start();
  await save(run, "index.html", "mine\n");
  hub.push({ "src/a.js": "theirs\n" });
  await run("githubCommit", { message: "one", branch: "main" });
  assert.equal(hub.files()["src/a.js"], "theirs\n");
  assert.equal(hub.files()["index.html"], "mine\r\n");
  assert.equal((await run("read", { path: "src/a.js" })).text, "theirs\n");

  await save(run, "index.html", "mine again\n");
  hub.push({ "index.html": "theirs\n" });
  await assert.rejects(run("githubCommit", { message: "two", branch: "main" }), /also changed index\.html/);
  assert.equal(hub.files()["index.html"], "theirs\n");
  assert.equal((await run("read", { path: "index.html" })).text, "mine again\n");
  const { state } = await run("githubCommit", { message: "two", branch: "my/idea" });
  assert.equal(state.github.branch, "my/idea");
  assert.equal(hub.files("my/idea")["index.html"], "mine again\r\n");
  assert.equal(hub.files()["index.html"], "theirs\n");
});

test("GitHub: drafts survive a restart, still notice clashes, and can be discarded", async () => {
  const first = await start();
  await save(first, "index.html", "draft\n");
  await first("delete", { path: "run.sh" });
  hub.push({ "index.html": "theirs\n" });
  const run = await start();
  assert.equal((await run("read", { path: "index.html" })).text, "draft\n");
  assert.deepEqual(await run("githubChanges"), [{ path: "index.html", what: "edited" }, { path: "run.sh", what: "deleted" }]);
  await assert.rejects(run("githubCommit", { message: "x", branch: "main" }), /also changed/);
  await run("githubDiscard");
  assert.equal((await run("read", { path: "index.html" })).text, "theirs\n");
  assert.equal(drafts.map.size, 0);
});

test("GitHub: an ended sign-in keeps the drafts", async () => {
  const run = await start();
  await save(run, "index.html", "draft\n");
  const real = hub.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => real(url, { ...init, headers: {} })) as typeof fetch;
  await assert.rejects(run("githubCommit", { message: "x", branch: "main" }), { status: 502, message: /sign-in has ended/ });
  assert.equal((await run("state")).github.user, undefined);
  assert.equal((await run("githubChanges")).length, 1);
});

test("Auto-commit: copies drafts to their own branch, leaves out secrets, and leaves main alone", async () => {
  const run = await start();
  const main = hub.refs.get("main")!;
  hub.push({ "x.js": "x" }, "handoff-drafts-old"); // A similar name must not be mistaken for it.
  assert.deepEqual(await run("githubBackUp", { now: true }), { leftOut: [] });
  await save(run, "index.html", "one\n");
  await save(run, ".env", "KEY=1");
  await run("delete", { path: "src/a.js" });
  const first = await run("githubBackUp", { now: true });
  assert.match(first.url, /commit/);
  assert.deepEqual(first.leftOut, [".env"]);
  assert.deepEqual(Object.keys(hub.files("handoff-drafts")), ["index.html", "pic.png", "run.sh"]);
  assert.equal(hub.refs.get("main"), main);
  assert.ok(![...hub.blobs.values()].some((b) => b.toString() === "KEY=1"), "the secret never left this computer");
  assert.equal((await run("githubChanges")).length, 3, "they are still drafts");
  assert.equal((await run("state")).github.branch, "main");

  const count = hub.commits.size;
  assert.equal((await run("githubBackUp", { now: true })).url, undefined);
  const again = await start(); // A reload finds the same drafts, which are already there.
  assert.equal((await again("githubBackUp", { now: true })).url, undefined);
  assert.equal(hub.commits.size, count);

  // Earlier copies stay in the branch's history, and a proper commit still goes to main.
  const before = hub.refs.get("handoff-drafts")!;
  await save(again, "index.html", "two\n");
  await again("githubBackUp", { now: true });
  assert.equal(hub.commits.get(hub.refs.get("handoff-drafts")!)!.parents[0], before);
  assert.match(hub.commits.get(hub.refs.get("handoff-drafts")!)!.message, /^Auto-commit: index\.html/);
  await again("delete", { path: ".env" });
  await again("githubCommit", { message: "Ready", branch: "main" });
  assert.equal(hub.files()["index.html"], "two\r\n");
  await save(again, "index.html", "three\n");
  await again("githubBackUp", { now: true });
  assert.deepEqual(hub.commits.get(hub.refs.get("handoff-drafts")!)!.parents.at(-1), hub.refs.get("main"));
});

test("Auto-commit: waits for a pause, but not forever", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const run = await start();
  const saved = async () => !!(await run("githubBackUp", { now: false })).url;
  await save(run, "index.html", "0\n");
  assert.equal(await saved(), false);
  now += 119_000;
  assert.equal(await saved(), false);
  now += 2_000;
  assert.equal(await saved(), true);
  now += 600_000;
  assert.equal(await saved(), false, "nothing new");
  let minutes = 0;
  for (; !(await saved()); minutes++) {
    await save(run, "index.html", `typing ${minutes}\n`);
    now += 60_000;
  }
  assert.equal(minutes, 10);
});

test("GitHub: the computer version keeps drafts in a file", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "handoff-drafts-"));
  try {
    const kept = draftsOnDisk(path.join(folder, "deep"));
    const key = "handoff:github:me/site:my/idea";
    assert.equal(kept.getItem(key), null);
    kept.setItem(key, "one");
    assert.equal(draftsOnDisk(path.join(folder, "deep")).getItem(key), "one");
    kept.removeItem(key);
    kept.removeItem(key);
    assert.equal(kept.getItem(key), null);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
