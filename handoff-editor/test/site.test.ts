import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Files, search } from "../src/core/files";
import { findGaps } from "../src/core/gaps";
import { EditMemory } from "../src/core/patterns";
import { Session } from "../src/server/session";
import type { ChatEvent, Proposal } from "../src/shared";
import { clean } from "../src/core/store";
import { BrowserFiles, PickedFolder } from "../src/site/files";
import { STARTER } from "../src/site/starter";
import { fakeClaude, say, use } from "./fakeClaude";

class FakeStorage {
  private readonly map = new Map<string, string>();
  full = false;
  get length() {
    return this.map.size;
  }
  key = (i: number) => [...this.map.keys()][i] ?? null;
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => {
    if (this.full) throw new Error("QuotaExceededError");
    this.map.set(k, v);
  };
  removeItem = (k: string) => void this.map.delete(k);
}

const missing = () => Object.assign(new Error("missing"), { name: "NotFoundError" });

/** Just enough of the browser's folder API. */
class FakeDir {
  readonly kind = "directory";
  readonly entries = new Map<string, FakeDir | FakeFile>();
  constructor(readonly name: string) {}
  async *values() {
    yield* this.entries.values();
  }
  async getDirectoryHandle(name: string, { create = false } = {}) {
    if (!this.entries.has(name) && create) this.entries.set(name, new FakeDir(name));
    const found = this.entries.get(name);
    if (!found) throw missing();
    if (found.kind !== "directory") throw Object.assign(new Error("not a folder"), { name: "TypeMismatchError" });
    return found;
  }
  async getFileHandle(name: string, { create = false } = {}) {
    if (!this.entries.has(name) && create) this.entries.set(name, new FakeFile(name));
    const found = this.entries.get(name);
    if (!found) throw missing();
    if (found.kind !== "file") throw Object.assign(new Error("not a file"), { name: "TypeMismatchError" });
    return found;
  }
  async removeEntry(name: string) {
    if (!this.entries.delete(name)) throw missing();
  }
}
class FakeFile {
  readonly kind = "file";
  content = "";
  constructor(readonly name: string) {}
  getFile = async () => new Blob([this.content]);
  createWritable = async () => {
    let next = "";
    return { write: async (s: string | Blob) => void (next += typeof s === "string" ? s : await s.text()), close: async () => void (this.content = next) };
  };
}

const places: [string, () => Files][] = [
  ["browser files", () => new BrowserFiles(new FakeStorage() as unknown as Storage)],
  ["a picked folder", () => new PickedFolder(new FakeDir("project") as unknown as FileSystemDirectoryHandle)],
];

for (const [name, make] of places) {
  test(`${name}: list, read, save, search and remove`, async () => {
    const files = make();
    await files.write("z.js", "let z = 1;\n", undefined);
    await files.write("src/deep/a.js", "let a = 1;\n", undefined);
    await files.write("src/b.js", "", undefined);
    assert.deepEqual((await files.list()).files, ["src/deep/a.js", "src/b.js", "z.js"]);
    assert.equal(await files.read("./src/deep/a.js"), "let a = 1;\n");
    assert.equal(await files.read("nope.js"), undefined);
    assert.deepEqual(await search(files, "let", 10), ["src/deep/a.js:1: let a = 1;", "z.js:1: let z = 1;"]);
    await files.remove("z.js", "let z = 1;\n");
    assert.equal(await files.read("z.js"), undefined);
  });

  test(`${name}: never saves over a change it hasn't seen`, async () => {
    const files = make();
    await files.write("a.js", "one", undefined);
    await assert.rejects(files.write("a.js", "two", undefined), { status: 409 });
    await assert.rejects(files.write("a.js", "two", "old"), { status: 409 });
    await assert.rejects(files.remove("a.js", "old"), { status: 409 });
    await files.write("a.js", "two", "one");
    assert.equal(await files.read("a.js"), "two");
  });

  test(`${name}: the user can rename and delete, but never onto another file`, async () => {
    const files = make();
    await files.write("a.js", "a", undefined);
    await files.write("b.js", "b", undefined);
    await files.write("src/c.js", "c", undefined);
    await assert.rejects(files.rename("a.js", "b.js"), { status: 409 });
    await assert.rejects(files.rename("a.js", "src"), /folder/);
    await assert.rejects(files.rename("a.js", "a.js/x"), /already a file/);
    await assert.rejects(files.rename("a.js", "b.js/x"), /already a file/);
    await assert.rejects(files.rename("a.js", "../a.js"), /outside/);
    await assert.rejects(files.rename("nope.js", "x.js"), { status: 404 });
    assert.equal(await files.read("a.js"), "a");
    assert.equal(await files.read("b.js"), "b");
    await files.rename("a.js", "new/a2.js");
    assert.deepEqual((await files.list()).files, ["new/a2.js", "src/c.js", "b.js"]);
    assert.equal(await files.read("new/a2.js"), "a");
    await files.delete("b.js");
    await assert.rejects(files.delete("b.js"), { status: 404 });
    await assert.rejects(files.delete("src"));
    assert.deepEqual((await files.list()).files, ["new/a2.js", "src/c.js"]);
  });

  test(`${name}: refuses to use a folder as a file`, async () => {
    const files = make();
    await files.write("src/a.js", "x", undefined);
    await assert.rejects(files.write("src", "x", undefined), /folder/);
  });

  test(`${name}: keeps secrets from the AI but not from the user`, async () => {
    const files = make();
    await files.write(".env", "KEY=1", undefined, true);
    await assert.rejects(files.read(".env"), /secrets/);
    assert.equal(await files.read(".env", true), "KEY=1");
    assert.deepEqual(await search(files, "KEY", 10), []);
  });
}

test("a picked folder keeps Windows line endings", async () => {
  const dir = new FakeDir("project");
  const file = await dir.getFileHandle("a.txt", { create: true });
  if (file.kind === "file") file.content = "\uFEFFone\r\ntwo\r\n";
  const files = new PickedFolder(dir as unknown as FileSystemDirectoryHandle);
  assert.equal(await files.read("a.txt"), "one\ntwo\n");
  await files.write("a.txt", "one\n2\n", "one\ntwo\n");
  assert.equal(file.kind === "file" && file.content, "\uFEFFone\r\n2\r\n");
});

test("full browser storage is explained", async () => {
  const storage = new FakeStorage();
  storage.full = true;
  await assert.rejects(new BrowserFiles(storage as unknown as Storage).write("a.js", "x", undefined), /storage is full/);
});

test("the starter file's two demos work", () => {
  assert.equal(findGaps(STARTER).length, 1);
  const memory = new EditMemory();
  const once = STARTER.replace("Home page: draft", "Home page: done");
  const twice = once.replace("About page: draft", "About page: done");
  assert.equal(memory.observe(STARTER, once), undefined);
  const lines = twice.split("\n");
  assert.deepEqual(memory.observe(once, twice)?.candidates.map((i) => lines[i].trim()), ["<p>Contact page: draft</p>", "<p>Photo page: draft</p>"]);
});

test("paths can't leave the project", () => {
  for (const bad of ["../a", "a/../../b", "/etc/passwd", "C:\\a", "\\\\server\\a", ".git/config", "", "."]) assert.throws(() => clean(bad, true), bad);
  assert.equal(clean(".\\src//a.js", false), "src/a.js");
});

let claude: Awaited<ReturnType<typeof fakeClaude>>;
before(async () => {
  claude = await fakeClaude();
  process.env.ANTHROPIC_BASE_URL = claude.url;
});
after(() => claude.close());

test("the website's chat asks for a key, suggests changes and has no commands", async () => {
  const files = new BrowserFiles(new FakeStorage() as unknown as Storage);
  await files.write("a.js", "var a = 1;\n", undefined);
  const session = new Session({ root: "Files in this browser", files }, true);
  await session.run("settings", { model: "claude-opus-5-6", effort: "medium" }, () => {});
  const talk = async (text: string) => {
    const events: ChatEvent[] = [];
    await session.run("chat", { text }, (e) => events.push(e));
    return events;
  };

  const first = (await talk("hi")).at(-1)!;
  assert.ok(first.type === "error" && first.needsKey);
  assert.equal(claude.requests.length, 0);

  await session.run("key", { key: "test" }, () => {});
  claude.replies.push(use(["edit_file", { path: "a.js", old_text: "var", new_text: "const" }], ["run_command", { command: "node a.js" }]), say("Done."));
  const events = await talk("Use const");
  assert.ok(!claude.requests[0].tools.some((t: { name: string }) => t.name === "run_command"));
  assert.match(claude.requests[0].system, /no way to run code/);
  assert.ok(events.some((e) => e.type === "tool_done" && !e.ok && /can't run here/.test(e.detail)));
  const found = events.find((e) => e.type === "proposal");
  assert.ok(found?.type === "proposal");
  assert.equal(await files.read("a.js"), "var a = 1;\n");
  const decided = (await session.run("decide", { id: found.proposal.id, accept: true }, () => {})) as Proposal;
  assert.deepEqual(decided.states, ["accepted"]);
  assert.equal(await files.read("a.js"), "const a = 1;\n");
});
