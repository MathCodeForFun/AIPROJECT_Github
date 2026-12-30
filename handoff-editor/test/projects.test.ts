import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { Database, ProjectFiles } from "../src/site/projects";
import { FakeSupabase } from "./fakeSupabase";

const realFetch = globalThis.fetch;
let supabase: FakeSupabase;
beforeEach(() => {
  supabase = new FakeSupabase();
  for (const name of ["a", "b"]) supabase.users.set(name, { id: name, password: "", confirmed: true });
  globalThis.fetch = supabase.fetch as typeof fetch;
});
afterEach(() => void (globalThis.fetch = realFetch));
const as = (user: string) => new Database(async () => supabase.session(user).access_token);

test("Account projects: list, save, rename and delete, but never onto another file", async () => {
  const db = as("a");
  const { id } = await db.create("Site", [{ path: "index.html", content: "hi" }, { path: "src/a b&c.js", content: "x" }]);
  const files = new ProjectFiles(db, id);
  assert.deepEqual((await files.list()).files, ["src/a b&c.js", "index.html"]);
  assert.equal(await files.read("src/a b&c.js"), "x");
  assert.equal(await files.read("nope"), undefined);
  await files.write("index.html", "one", "hi", true);
  await files.write("index.html", "two", "one", true);
  await files.write("new.js", "", undefined, true);
  await assert.rejects(files.write("src", "x", undefined, true), /folder/);
  await assert.rejects(files.write("index.html", "x", "hi", true), { status: 409 });
  await assert.rejects(files.rename("new.js", "index.html"), { status: 409 });
  await assert.rejects(files.rename("nope", "x"), { status: 404 });
  await files.rename("new.js", "lib/n.js");
  await files.write("lib/n.js", "moved", "", true);
  await files.delete("index.html");
  await assert.rejects(files.delete("index.html"), { status: 404 });
  assert.deepEqual((await files.list()).files, ["lib/n.js", "src/a b&c.js"]);
});

test("Account projects: two windows can't overwrite each other", async () => {
  const db = as("a");
  const { id } = await db.create("Site", [{ path: "a.js", content: "one" }]);
  const [first, second] = [new ProjectFiles(db, id), new ProjectFiles(db, id)];
  // The other window saves in the moment between this one's check and its save.
  const real = supabase.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      globalThis.fetch = real as typeof fetch;
      await second.write("a.js", "theirs", "one", true);
    }
    return real(url, init);
  }) as typeof fetch;
  await assert.rejects(first.write("a.js", "mine", "one", true), { status: 409 });
  assert.equal(await first.read("a.js"), "theirs");
});

test("Account projects: logging out is an error, not an empty project", async () => {
  let token: string | undefined = supabase.session("a").access_token;
  const db = new Database(async () => token);
  const files = new ProjectFiles(db, (await db.create("Site", [{ path: "a.js", content: "one" }])).id);
  token = undefined;
  await assert.rejects(files.read("a.js"), { status: 502, message: /Log in again/ });
  await assert.rejects(files.list(), { status: 502 });
});

test("Account projects: long lists come in full, and a failed copy leaves nothing behind", async () => {
  const db = as("a");
  const many = Array.from({ length: 1234 }, (_, i) => ({ path: `f${i}.js`, content: "" }));
  const { id } = await db.create("Big", many);
  assert.equal((await new ProjectFiles(db, id).list()).files.length, 1234);
  await assert.rejects(db.create("Broken", [...many.slice(0, 20), many[0]]));
  assert.deepEqual((await db.projects()).map((p) => p.name), ["Big"]);
  assert.deepEqual(await as("b").projects(), []);
});
