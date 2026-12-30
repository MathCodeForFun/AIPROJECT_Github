import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { Session } from "../src/server/session";
import { ChatEvent, DEFAULT_MODEL, Proposal } from "../src/shared";
import { BrowserFiles } from "../src/site/files";
import { fakeClaude, say as claudeSays } from "./fakeClaude";

/** Stands in for OpenRouter. A reply is an error status, or the chunks to stream. */
type Reply = number | object[] | "hang";
const requests: { auth?: string; body: any }[] = [];
const replies: Reply[] = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c)).on("end", () => {
    requests.push({ auth: req.headers.authorization, body: JSON.parse(body) });
    const reply = replies.shift() ?? 400;
    if (reply === "hang") return;
    if (typeof reply === "number") return res.writeHead(reply).end(JSON.stringify({ error: { code: reply, message: "test error" } }));
    res.writeHead(200, { "content-type": "text/event-stream" }).write(": OPENROUTER PROCESSING\n\n");
    for (const chunk of reply) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    res.end("data: [DONE]\n\n");
  });
});
const chunk = (delta: object, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
const say = (...parts: string[]): Reply => [...parts.map((content) => chunk({ content })), chunk({ content: "" }, "stop")];
const call = (index: number, id: string, name: string, input: object) => {
  const json = JSON.stringify(input);
  return [
    chunk({ tool_calls: [{ index, id, type: "function", function: { name, arguments: "" } }] }),
    chunk({ tool_calls: [{ index, function: { arguments: json.slice(0, 7) } }] }),
    chunk({ tool_calls: [{ index, function: { arguments: json.slice(7) } }] }),
  ];
};

let session: Session;
let files: BrowserFiles;
before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => (server.closeAllConnections(), server.close()));
beforeEach(async () => {
  requests.length = replies.length = 0;
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  files = new BrowserFiles(storage as unknown as Storage);
  await files.write("a.js", "var a = 1;\n", undefined);
  session = new Session({ root: "test", files }, true);
});
const run = (route: Parameters<Session["run"]>[0], body: object) => session.run(route, body, () => {});
const connect = () => run("key", { key: "free-key" });
async function talk(text: string) {
  const events: ChatEvent[] = [];
  await session.run("chat", { text }, (e) => events.push(e));
  return events;
}

test("a free model is the default, and it asks for a key first", async () => {
  assert.match(DEFAULT_MODEL, /:free$/);
  const last = (await talk("hi")).at(-1)!;
  assert.ok(last.type === "error" && last.needsKey && /OpenRouter/.test(last.message));
  assert.equal(requests.length, 0);
});

test("the free chat streams text, uses tools and suggests changes", async () => {
  await connect();
  const thought = { type: "reasoning.text", text: "hmm", index: 0 };
  replies.push(
    [
      chunk({ reasoning_details: [thought] }),
      chunk({ content: "Looking." }),
      ...call(0, "c1", "edit_file", { path: "a.js", old_text: "var", new_text: "const" }),
      ...call(1, "c2", "read_file", { path: "nope.js" }),
      chunk({}, "tool_calls"),
      { ...chunk({}, "tool_calls"), usage: { total_tokens: 1 } },
    ],
    say("Do", "ne."),
  );
  const events = await talk("Use const");
  assert.equal(events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""), "Looking.Done.");
  const [first, second] = requests;
  assert.equal(first.auth, "Bearer free-key");
  assert.equal(first.body.model, DEFAULT_MODEL);
  assert.equal(first.body.messages[0].role, "system");
  assert.ok(first.body.tools.every((t: any) => t.type === "function" && t.function.parameters.type === "object"));
  const [assistant, ok, bad] = second.body.messages.slice(-3);
  assert.equal(assistant.content, "Looking.");
  assert.deepEqual(assistant.tool_calls.map((c: any) => c.id), ["c1", "c2"]);
  assert.deepEqual(assistant.reasoning_details, [thought]);
  assert.deepEqual(ok, { role: "tool", tool_call_id: "c1", content: "Added to your suggestions." });
  assert.match(bad.content, /^Error: nope\.js doesn't exist/);

  const found = events.find((e) => e.type === "proposal");
  assert.ok(found?.type === "proposal");
  await run("decide", { id: found.proposal.id, accept: true });
  assert.equal(await files.read("a.js"), "const a = 1;\n");
});

test("gaps are filled, even if the model wraps its JSON in a code fence", async () => {
  await connect();
  await files.write("g.js", "// @ai: go\n", undefined);
  replies.push(say("```json\n", '{"fills":[{"id":0,"code":"go();"}]}', "\n```"));
  const { proposal } = (await run("fill", { path: "g.js" })) as { proposal: Proposal };
  assert.deepEqual(proposal.hunks[0].newLines, ["go();"]);
  assert.equal(requests[0].body.response_format.json_schema.schema.type, "object");
});

test("problems are explained, and a dropped or garbled answer is tried again", async () => {
  await connect();
  for (const [reply, expected] of [
    [401, /didn't accept/],
    [404, /isn't available/],
    [429, /free limit/],
    [[chunk({ content: "Hal" }), { error: { code: 503, message: "x" }, ...chunk({ content: "" }, "error") }], /isn't working/],
    [[chunk({ content: "Hal" }, "length")], /too long/],
  ] as [Reply, RegExp][]) {
    replies.push(reply);
    const last = (await talk("x")).at(-1)!;
    assert.ok(last.type === "error");
    assert.match(last.message, expected);
    assert.equal(last.needsKey, reply === 401);
  }
  replies.push([chunk({ content: "Hal" })], [chunk({ tool_calls: [{ index: 0, id: "c", function: { name: "list_files", arguments: "{oops" } }] }, "tool_calls")], say("Hello"));
  const events = await talk("x");
  assert.equal(events.filter((e) => e.type === "restart").length, 2);
  assert.equal(events.at(-1)!.type, "done");
});

test("Stop ends a free request without trying again", async () => {
  await connect();
  replies.push("hang");
  const running = talk("x");
  while (!requests.length) await new Promise((r) => setTimeout(r, 10));
  await run("cancel", {});
  const events = await running;
  assert.deepEqual(events.map((e) => e.type), ["error"]);
  assert.ok(events[0].type === "error" && events[0].message === "Stopped.");
  assert.equal(requests.length, 1);
});

test("keys stay with their own service when the user switches to Claude mid-chat", async () => {
  const claude = await fakeClaude();
  const old = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = claude.url;
  try {
    await connect();
    replies.push([...call(0, "odd id!", "list_files", {}), chunk({}, "tool_calls")], [chunk({}, "stop")]);
    await talk("first");
    await run("settings", { model: "claude-opus-5-6", effort: "medium" });
    const last = (await talk("second")).at(-1)!;
    assert.ok(last.type === "error" && last.needsKey && /Claude/.test(last.message));
    assert.equal(claude.requests.length, 0);

    await run("key", { key: "claude-key" });
    claude.replies.push(claudeSays("hi"));
    assert.equal((await talk("third")).at(-1)!.type, "done");
    const history = claude.requests[0].messages;
    assert.match(history[1].content[0].id, /^[\w-]+$/);
    assert.equal(history[1].content[0].id, history[2].content[0].tool_use_id);
    assert.ok(history.every((m: any) => m.content.length > 0));
  } finally {
    if (old === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = old;
    claude.close();
  }
});
