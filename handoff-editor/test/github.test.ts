import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { Session } from "../src/server/session";
import { Drafts, GitHub, GitHubFiles } from "../src/site/repository";

/** Just enough of GitHub: one repository, stored the way git stores it. */
class FakeGitHub {
  readonly blobs = new Map<string, Buffer>();
  readonly trees = new Map<string, Map<string, { mode: string; type: string; sha: string }>>();
  readonly commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  readonly refs = new Map<string, string>();
  readonly calls: string[] = [];
  /** What the site's own sign-in code answers. */
  access: Response | undefined;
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
    if (url === "/auth/token") return this.access ?? reply({ token: "good" });
    if ((init.headers as Record<string, string>).authorization !== "Bearer good") return reply({ message: "Bad credentials" }, 401);
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    this.calls.push(`${init.method} ${pathname}`);
    const repo = { full_name: "me/site", private: true, default_branch: "main", permissions: { push: true } };
    if (pathname === "/user/repos") return reply([repo, { ...repo, full_name: "me/readonly", permissions: { push: false } }]);
    if (pathname === "/repos/me/site") return reply(repo);
    const [, kind, rest = ""] = /^\/repos\/me\/site\/git\/(\w+)\/?(.*)$/.exec(pathname) ?? [];
    if (init.method === "GET") {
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

async function start() {
  const gitHub = new GitHub();
  const files = await GitHubFiles.open(gitHub, "me/site", "", drafts);
  const session = new Session({ root: files.repo, files }, true);
  return Object.assign((route: any, body: unknown = {}): Promise<any> => session.run(route, body, () => {}), { files, gitHub });
}
const save = async (run: Awaited<ReturnType<typeof start>>, file: string, text: string) => run("save", { path: file, text, base: (await run("read", { path: file }).catch(() => ({ text: null }))).text });

test("GitHub: lists only repositories you can change", async () => {
  assert.deepEqual(await new GitHub().repos(), [{ name: "me/site", private: true }]);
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

  const { url } = await run.files.commit("Mine", "main");
  assert.match(url, /^https:\/\/github\.com\//);
  assert.deepEqual(Object.keys(hub.files()), ["go.sh", "img/pic.png", "index.html", "new/b.js"]);
  assert.equal(hub.files()["index.html"], "<h1>bye</h1>\r\n");
  const tree = hub.trees.get(hub.commits.get(hub.refs.get("main")!)!.tree)!;
  assert.equal(tree.get("go.sh")!.mode, "100755");
  assert.deepEqual([...hub.blobs.get(tree.get("img/pic.png")!.sha)!], [0xff, 0xfe, 0]);
  assert.deepEqual(run.files.changed(), []);
  assert.equal(drafts.map.size, 0);
  await assert.rejects(run.files.commit("x", "main"), /nothing to commit/);
});

test("GitHub: putting things back leaves nothing to commit", async () => {
  const run = await start();
  await save(run, "index.html", "x\n");
  await save(run, "index.html", "<h1>hi</h1>\n");
  await run("rename", { from: "src/a.js", to: "c.js" });
  await run("rename", { from: "c.js", to: "src/a.js" });
  await save(run, "temp.js", "x");
  await run("delete", { path: "temp.js" });
  assert.deepEqual(run.files.changed(), []);
});

test("GitHub: other people's commits are kept, and clashes go to a new branch", async () => {
  const run = await start();
  await save(run, "index.html", "mine\n");
  hub.push({ "src/a.js": "theirs\n" });
  await run.files.commit("one", "main");
  assert.equal(hub.files()["src/a.js"], "theirs\n");
  assert.equal(hub.files()["index.html"], "mine\r\n");
  assert.equal((await run("read", { path: "src/a.js" })).text, "theirs\n");

  await save(run, "index.html", "mine again\n");
  hub.push({ "index.html": "theirs\n" });
  await assert.rejects(run.files.commit("two", "main"), /also changed index\.html/);
  assert.equal(hub.files()["index.html"], "theirs\n");
  assert.equal((await run("read", { path: "index.html" })).text, "mine again\n");
  await run.files.commit("two", "my/idea");
  assert.equal(run.files.branch, "my/idea");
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
  assert.deepEqual(run.files.changed(), [{ path: "index.html", what: "edited" }, { path: "run.sh", what: "deleted" }]);
  await assert.rejects(run.files.commit("x", "main"), /also changed/);
  await run.files.discard();
  assert.equal((await run("read", { path: "index.html" })).text, "theirs\n");
  assert.equal(drafts.map.size, 0);
});

test("GitHub: ended access keeps the drafts, and can be allowed again", async () => {
  const run = await start();
  await save(run, "index.html", "draft\n");
  hub.access = new Response('{"token":"old"}');
  run.gitHub.forget();
  await assert.rejects(run.files.commit("x", "main"), { status: 502, message: /access has ended/ });
  assert.equal(run.gitHub.needsAccess, true);
  hub.access = new Response("", { status: 401 });
  await assert.rejects(run.files.commit("x", "main"), /access has ended/);
  assert.equal(run.files.changed().length, 1);
  hub.access = undefined;
  await run.files.commit("x", "main");
  assert.equal(run.gitHub.needsAccess, false);
  assert.equal(hub.files()["index.html"], "draft\r\n");
});
