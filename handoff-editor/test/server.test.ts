import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { EditorServer } from "../src/server/app";
import type { ChatEvent, Mode, Proposal } from "../src/shared";
import { fakeClaude, json, say, use } from "./fakeClaude";

let claude: Awaited<ReturnType<typeof fakeClaude>>;
let server: EditorServer;
let root: string;
let url: string;

before(async () => {
  claude = await fakeClaude();
  process.env.ANTHROPIC_BASE_URL = claude.url;
  process.env.ANTHROPIC_API_KEY = "test";
});
after(() => claude.close());
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "handoff-"));
  server = new EditorServer(root, root);
  await new Promise<void>((r) => server.http.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
  await api("settings", { model: "claude-opus-5-6", effort: "medium" });
});
afterEach(async () => {
  server.http.closeAllConnections();
  server.http.close();
  assert.equal(claude.replies.length, 0, "every prepared reply was used");
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

const headers = () => ({ "content-type": "application/json", "x-handoff-token": server.token });
async function api<T = any>(route: string, body: unknown = {}): Promise<{ status: number; body: T }> {
  const res = await fetch(`${url}/api/${route}`, { method: "POST", headers: headers(), body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function chat(text: string, onEvent?: (e: ChatEvent) => void, selection?: object): Promise<ChatEvent[]> {
  const res = await fetch(`${url}/api/chat`, { method: "POST", headers: headers(), body: JSON.stringify({ text, selection }) });
  const events: ChatEvent[] = [];
  let rest = "";
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream()) as any) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      events.push(JSON.parse(line));
      onEvent?.(events.at(-1)!);
    }
  }
  return events;
}
const mode = (m: Mode) => api("mode", { mode: m });
const put = (name: string, text: string) => writeFile(path.join(root, name), text);
const get = (name: string) => readFile(path.join(root, name), "utf8");
const proposals = (events: ChatEvent[]) => events.flatMap((e) => (e.type === "proposal" ? [e.proposal] : []));
const results = () => claude.requests.at(-1).messages.at(-1).content;

test("Assist: edits wait for the user, piece by piece, and the AI hears what was decided", async () => {
  await put("a.js", "one();\r\ntwo();\r\nthree();\r\n");
  claude.replies.push(
    use(["read_file", { path: "a.js" }]),
    use(["edit_file", { path: "./a.js", old_text: "one()", new_text: "ONE()" }], ["edit_file", { path: "a.js", old_text: "three()", new_text: "THREE()" }]),
    use(["read_file", { path: "a.js" }], ["run_command", { command: "echo hi" }]),
    say("Done."),
  );
  const events = await chat("shout", undefined, { path: "a.js", from: 1, to: 1, text: "one();" });
  assert.match(results()[0].content, /ONE\(\);\ntwo\(\);\nTHREE/);
  assert.match(results()[1].content, /only run in Auto/);
  assert.equal(await get("a.js"), "one();\r\ntwo();\r\nthree();\r\n");
  const [p, ...others] = proposals(events);
  assert.equal(others.length, 0);
  assert.equal(p.hunks.length, 2);

  await api("decide", { id: p.id, hunks: [1], accept: true });
  const { body } = await api<Proposal>("decide", { id: p.id, hunks: [0], accept: false });
  assert.deepEqual(body.states, ["rejected", "accepted"]);
  assert.equal(await get("a.js"), "one();\r\ntwo();\r\nTHREE();\r\n");

  claude.replies.push(say("ok"));
  await chat("thanks");
  const sent = claude.requests.at(-1).messages;
  assert.match(sent[0].content, /Selected lines 1 to 1:\n<selection>\none\(\);/);
  assert.match(sent.at(-1).content, /1 accepted, 1 rejected/);
});

test("Assist: accepting refuses to overwrite lines the user changed", async () => {
  await put("a.js", "a();\nb();\n");
  claude.replies.push(use(["edit_file", { path: "a.js", old_text: "a()", new_text: "AI()" }], ["write_file", { path: "new.js", content: "hi\n" }]), say(""));
  const [edit, create] = proposals(await chat("x"));
  await put("a.js", "mine();\nb();\n");
  await put("new.js", "");
  assert.deepEqual((await api<Proposal>("decide", { id: edit.id, accept: true })).body.states, ["stale"]);
  assert.deepEqual((await api<Proposal>("decide", { id: create.id, accept: true })).body.states, ["stale"]);
  assert.equal(await get("a.js"), "mine();\nb();\n");
  await rm(path.join(root, "new.js"));
  await api("decide", { id: create.id, accept: true });
  assert.equal(await get("new.js"), "hi\n");
});

test("Auto: edits, runs, respects No, stays in the project, and can be undone", async () => {
  await mode("auto");
  await put("a.js", "console.log(1);\n");
  await put(".env", "SECRET=1");
  const start = claude.requests.length;
  claude.replies.push(
    use(["edit_file", { path: "a.js", old_text: "1", new_text: "2 + 40" }]),
    use(["run_command", { command: "node a.js && node -p process.env.ANTHROPIC_API_KEY" }], ["run_command", { command: "echo no" }]),
    use(["read_file", { path: ".env" }], ["write_file", { path: "../escape.txt", content: "x" }], ["write_file", { path: "a.js", content: "unread" }], ["search", { text: "SECRET" }], ["edit_file", { path: "a.js" }]),
    use(["write_file", { path: "lib/new.js", content: "new\n" }]),
    say("All done."),
  );
  const asked: string[] = [];
  const events = await chat("make it 42", (e) => {
    if (e.type !== "approval") return;
    asked.push(e.command);
    void api("approve", { id: e.id, answer: asked.length === 1 ? "once" : "no" });
  });
  assert.equal(asked.length, 2);
  const [, edit, run, bad] = claude.requests.slice(start).map((r) => r.messages.at(-1).content);
  assert.equal(edit[0].is_error, undefined);
  assert.match(run[0].content, /42\r?\nundefined\r?\n\[Exit code 0\]/);
  assert.match(run[1].content, /declined/);
  assert.deepEqual(bad.map((r: any) => !!r.is_error), [true, true, true, false, true]);
  assert.equal(bad[3].content, "No matches.");
  assert.equal(existsSync(path.join(root, "..", "escape.txt")), false);
  assert.equal(await get("lib/new.js"), "new\n");
  assert.deepEqual(events.at(-1), { type: "done", changed: ["a.js", "lib/new.js"] });

  assert.deepEqual((await api("undo")).body, { restored: ["a.js", "lib/new.js"], skipped: [] });
  assert.equal(await get("a.js"), "console.log(1);\n");
  assert.equal(existsSync(path.join(root, "lib/new.js")), false);
});

test("Auto: undo leaves a file alone if the user edited it since", async () => {
  await mode("auto");
  await put("a.js", "a\n");
  claude.replies.push(use(["edit_file", { path: "a.js", old_text: "a", new_text: "b" }]), say("ok"));
  await chat("x");
  await api("save", { path: "a.js", text: "mine b\n", base: "b\n" });
  assert.deepEqual((await api("undo")).body, { restored: [], skipped: ["a.js"] });
  assert.equal(await get("a.js"), "mine b\n");
});

test("Switching to Manual stops the run and its command, and the chat still works after", async () => {
  await mode("auto");
  await put("slow.js", "const fs = require('fs'); fs.writeFileSync('started', ''); setTimeout(() => fs.writeFileSync('late', ''), 2000);");
  claude.replies.push(use(["run_command", { command: "node slow.js" }], ["list_files", {}]));
  const running = chat("run", (e) => e.type === "approval" && void api("approve", { id: e.id, answer: "once" }));
  while (!existsSync(path.join(root, "started"))) await new Promise((r) => setTimeout(r, 25));
  await mode("manual");
  const events = await running;
  assert.deepEqual(events.at(-1), { type: "error", message: "Stopped.", needsKey: false, changed: [] });
  assert.equal((await api("chat", { text: "x" })).status, 409);
  await new Promise((r) => setTimeout(r, 2200));
  assert.equal(existsSync(path.join(root, "late")), false);

  await mode("assist");
  claude.replies.push(say("hello"));
  assert.equal((await chat("again")).at(-1)!.type, "done");
  // Every tool call must have a result, or the real API rejects the conversation.
  const messages = claude.requests.at(-1).messages;
  const calls = messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : []));
  assert.equal(calls.filter((c: any) => c.type === "tool_use").length, 2);
  assert.equal(calls.filter((c: any) => c.type === "tool_result").length, 2);
});

test("The preview page is sealed off, and the editor page can't be framed", async () => {
  await put("run.html", "preview");
  await put("index.html", "__TOKEN__");
  const rules = async (page: string) => (await fetch(url + page)).headers.get("content-security-policy")!;
  assert.match(await rules("/run.html"), /^sandbox allow-scripts allow-forms allow-modals;/);
  assert.match(await rules("/"), /frame-ancestors 'none'/);
  // Sandboxed pages send "null" as their origin.
  assert.equal((await fetch(`${url}/api/state`, { method: "POST", headers: { ...headers(), origin: "null" }, body: "{}" })).status, 403);
});

test("Stop works while waiting for the AI, and one job runs at a time", async () => {
  claude.replies.push({ hang: true });
  const start = claude.requests.length;
  const running = chat("x");
  while (claude.requests.length === start) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await api("fill", { path: "a.js" })).status, 409);
  await api("cancel");
  assert.equal(((await running).at(-1) as any).message, "Stopped.");
});

test("Gaps: only the marked place changes, and Auto applies it directly", async () => {
  await put("g.py", "def f(x):\n    # @ai: double it\n\nmine = 1\n");
  claude.replies.push(json({ fills: [{ id: 0, code: "return x * 2" }, { id: 9, code: "bad" }] }));
  const { body } = await api<{ proposal: Proposal }>("fill", { path: "g.py" });
  await api("decide", { id: body.proposal.id, accept: true });
  assert.equal(await get("g.py"), "def f(x):\n    return x * 2\n\nmine = 1\n");

  await mode("auto");
  await put("h.js", "// @ai: go\n");
  claude.replies.push(json({ fills: [{ id: 0, code: "go();" }] }));
  assert.deepEqual((await api("fill", { path: "h.js", line: 0 })).body, { applied: "Filled 1 of 1 gap." });
  assert.equal(await get("h.js"), "go();\n");
});

test("Finishing an edit touches only the offered lines that still read the same", async () => {
  await put("a.js", "const a;\nvar b;\nvar CHANGED;\nkeep;\n");
  claude.replies.push(json({ lines: [{ line: 2, new_text: "const b;" }, { line: 3, new_text: "no" }, { line: 4, new_text: "no" }] }));
  const { body } = await api("finish", { path: "a.js", examples: [], lines: [{ line: 1, text: "var b;" }, { line: 2, text: "var c;" }] });
  await api("decide", { id: body.proposal.id, accept: true });
  assert.equal(await get("a.js"), "const a;\nconst b;\nvar CHANGED;\nkeep;\n");
});

test("Saving never overwrites a newer version, and keeps line endings and BOM", async () => {
  await put("a.txt", "\uFEFFa\r\nb\r\n");
  assert.equal((await api("read", { path: "a.txt" })).body.text, "a\nb\n");
  assert.equal((await api("save", { path: "a.txt", text: "x\nb\n", base: "a\nb\n" })).status, 200);
  assert.equal(await get("a.txt"), "\uFEFFx\r\nb\r\n");
  assert.equal((await api("save", { path: "a.txt", text: "old", base: "a\nb\n" })).status, 409);
  assert.equal((await api("save", { path: "a.txt", text: "", base: null })).status, 409);
  await writeFile(path.join(root, "bin"), Buffer.from([0xff, 0xfe, 0]));
  assert.equal((await api("read", { path: "bin" })).status, 400);
});

test("The user can rename and delete files of any kind, but never onto another file", async () => {
  await put("a.js", "a");
  await put("b.js", "b");
  await put(".env", "K=1");
  await writeFile(path.join(root, "pic.png"), Buffer.from([0xff, 0xfe, 0]));
  const rename = async (from: string, to: string) => (await api("rename", { from, to })).status;
  assert.equal(await rename("a.js", "b.js"), 409);
  assert.equal(await rename("a.js", "../a.js"), 400);
  assert.equal(await rename("a.js", "a.js/x"), 400);
  assert.equal(await rename("a.js", ".git/x"), 400);
  assert.equal(await rename("nope.js", "x.js"), 404);
  assert.equal(await get("b.js"), "b");
  assert.equal(await rename("a.js", "A.js"), 200);
  assert.ok((await api("files")).body.files.includes("A.js"));
  assert.equal(await rename("A.js", "lib/c.js"), 200);
  assert.equal(await get("lib/c.js"), "a");
  assert.equal(await rename("pic.png", "photo.png"), 200);
  assert.equal((await api("delete", { path: "lib" })).status, 400);
  assert.equal((await api("delete", { path: "../x" })).status, 400);
  for (const file of ["photo.png", ".env", "b.js"]) assert.equal((await api("delete", { path: file })).status, 200);
  assert.equal((await api("delete", { path: "b.js" })).status, 404);
  assert.deepEqual((await api("files")).body.files, ["lib/c.js"]);
});

test("Suggestions and undo follow a renamed file", async () => {
  await put("a.js", "a\n");
  claude.replies.push(use(["edit_file", { path: "a.js", old_text: "a", new_text: "b" }]), say("ok"));
  const [p] = proposals(await chat("x"));
  await api("rename", { from: "a.js", to: "z.js" });
  const { body } = await api<Proposal>("decide", { id: p.id, accept: true });
  assert.deepEqual([body.path, body.states], ["z.js", ["accepted"]]);
  assert.equal(await get("z.js"), "b\n");

  await mode("auto");
  claude.replies.push(use(["edit_file", { path: "z.js", old_text: "b", new_text: "c" }]), say("ok"));
  await chat("x");
  await api("rename", { from: "z.js", to: "y.js" });
  assert.deepEqual((await api("undo")).body, { restored: ["y.js"], skipped: [] });
  assert.equal(await get("y.js"), "b\n");
});

test("Other websites can't reach the server", async () => {
  await put("index.html", "__TOKEN__");
  const send = (extra: Record<string, string>, route = "/api/state", method = "POST") =>
    new Promise<number>((resolve, reject) => {
      const req = request(url + route, { method, headers: { ...headers(), ...extra } }, (res) => (res.resume(), resolve(res.statusCode!)));
      req.on("error", reject).end(method === "POST" ? "{}" : undefined);
    });
  assert.equal(await send({}), 200);
  assert.equal(await send({ "x-handoff-token": "wrong" }), 403);
  assert.equal(await send({ host: "evil.example" }), 403);
  assert.equal(await send({ host: "evil.example" }, "/", "GET"), 403);
  assert.equal(await send({ origin: "https://evil.example" }), 403);
  assert.equal(await send({}, "/..%2fsecret.html", "GET"), 404);
});

test("A rejected key asks to connect", async () => {
  claude.replies.push({ status: 401 });
  const last = (await chat("x")).at(-1)!;
  assert.equal(last.type === "error" && last.needsKey, true);
});
