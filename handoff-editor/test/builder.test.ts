import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Script } from "node:vm";
import { FUNCTION_TOPICS, writeFunction } from "../src/core/builder/functions";
import { findTopics, readDetails } from "../src/core/builder/language";
import { classifier } from "../src/core/builder/model";
import { addPart, newPage, PAGE_TOPICS } from "../src/core/builder/page";
import { fillFor, makePlan, repeatEdit } from "../src/server/builder";
import { Session } from "../src/server/session";
import type { ChatEvent, Proposal } from "../src/shared";
import { BrowserFiles } from "../src/site/files";
import { UNSEEN } from "./requests";

let session: Session;
let files: BrowserFiles;
beforeEach(async () => {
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
  session = new Session({ root: "test", files }, true);
  await run("settings", { model: "code-builder", effort: "medium" });
});
const run = (route: Parameters<Session["run"]>[0], body: object) => session.run(route, body, () => {});

/** Sends a message with no key, and accepts whatever is suggested. */
async function talk(text: string, open?: string) {
  const events: ChatEvent[] = [];
  await session.run("chat", { text, ...(open && { selection: { path: open, from: 0, to: 0, text: "" } }) }, (e) => events.push(e));
  assert.equal(events.find((e) => e.type === "error"), undefined);
  const proposals = events.flatMap((e) => (e.type === "proposal" ? [e.proposal] : []));
  for (const { id } of proposals) await run("decide", { id, accept: true });
  return { said: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""), paths: proposals.map((p) => p.path) };
}

/** A short name for what a request was understood as. */
function understood(text: string, open = "index.html"): string {
  const plan = makePlan(text, open);
  if (plan.kind === "page") return `${plan.fresh ? "new " : ""}page: ${plan.topics.map((t) => t.id).join(" ")}`;
  if (plan.kind === "function") return `${plan.language}: ${plan.topic.id}`;
  return plan.kind === "style" ? `style: ${plan.styles.map((s) => `${s.selector} { ${s.rules.join(" ")} }`).join(" ")}` : "say";
}

test("plain requests are understood", () => {
  for (const [text, expected, open] of [
    ["add a to-do list", "page: todo"],
    ["Make me a calculator", "page: calculator"],
    ["can you add a contact form please", "page: form"],
    ["add a nav bar and a footer", "page: navbar footer"],
    ["add a calculater", "page: calculator"],
    ["create a guessing game from 1 to 50", "page: guess"],
    ["add a red button", "page: button"],
    ["Make a website about dogs with a gallery", "new page: hero gallery"],
    ["make the heading blue and centered", "style: h1 { color: blue; text-align: center; }"],
    ["change the background to #ffeecc", "style: body { background: #ffeecc; }"],
    ["make the buttons rounded with 12px padding", "style: button { border-radius: 8px; padding: 12px; }"],
    ["add a border to the images", "style: img { border: 1px solid currentcolor; }"],
    ["write a function that reverses text", "js: reverse"],
    ["write a python function to check if a number is prime", "py: prime"],
    ["sort a list of numbers", "js: sort", "app.js"],
    ["find the average", "py: average", "main.py"],
    ["convert fahrenheit to celsius in javascript", "js: celsius"],
    ["convert celsius to fahrenheit in javascript", "js: fahrenheit"],
    ["what is a variable?", "say"],
    ["how do I make a table?", "say"],
    ["fix the bug in my code", "say"],
    ["hello", "say"],
    ["make a counter and a timer", "page: counter countdown"],
    ["delete the footer", "say"],
    ["don't add a footer", "say"],
    ["change the heading to say Hello", "say"],
    ["why doesn't my button work?", "say"],
    ["create a snake game", "say"],
    ["make a tic tac toe game", "say"],
    ["make a game", "page: guess"],
    ["add a picture of a cat", "page: image"],
    ["build a login page", "new page: hero login"],
    ["add a navbar with links to Home and About", "page: navbar"],
    ["make a drop down menu", "page: dropdown"],
    ["add a link to example.org", "page: link"],
    ["make a button that changes the background color", "page: recolor"],
    ["center the button", "style: button { display: block; margin: 0 auto; }"],
    ["make the page dark", "style: body { background: #16191c; color: #eee; }"],
    ["remove duplicates from a list", "js: unique", "app.js"],
  ]) assert.equal(understood(text, open), expected, text);
});

test("the model understands requests it wasn't trained on, better than matching words does", (t) => {
  const topics = [...PAGE_TOPICS, ...FUNCTION_TOPICS];
  assert.deepEqual(classifier().labels, topics.map((topic) => topic.id), "Run npm run train.");
  const sorted = (ids: string[]) => ids.sort().join(" ");
  const score = (read: (request: string) => string[]) => {
    const wrong = UNSEEN.filter(([request, expected]) => sorted(read(request)) !== sorted(expected.split(" ")));
    return { right: UNSEEN.length - wrong.length, wrong: wrong.map(([request, expected]) => `${request} => ${read(request)} (not ${expected || "nothing"})`) };
  };
  const covered = (ids: string[]) => ids.filter((id) => !ids.some((other) => topics.find((topic) => topic.id === other)?.covers?.includes(id)));
  const model = score((request) => covered(classifier().guess(request).flatMap((g) => (g.chance >= 0.5 ? [g.id] : []))).concat([]));
  const matching = score((request) => findTopics(request, topics).map((found) => found.topic.id));
  t.diagnostic(`model ${model.right}, matching words ${matching.right}, of ${UNSEEN.length}\n${model.wrong.join("\n")}`);
  assert.ok(model.right > matching.right);
  assert.ok(model.right >= UNSEEN.length * 0.75, model.wrong.join("\n"));
});

test("languages it doesn't know are refused, not swapped", () => {
  for (const [text, open, expected] of [
    ["write a Java function that reverses text", "", /can't write Java\./],
    ["create a SQL table", "index.html", /can't write SQL\./],
    ["sort a list in C++", "", /can't write C\+\+\./],
    ["write C# code to sort a list", "", /can't write C#\./],
    ["sort a list in Go", "", /can't write Go\./],
    ["write a C program that prints hello world", "", /can't write C\./],
    ["write a function that reverses text", "Main.java", /language of this file/],
  ] as const) {
    const plan = makePlan(text, open);
    assert.ok(plan.kind === "say", text);
    assert.match(plan.text, expected);
  }
  assert.equal(understood("write a JavaScript function that reverses text", "Main.java"), "js: reverse");
  assert.equal(understood("make a page about java coffee with a footer"), "new page: hero footer");
});

test("questions get an explanation, not a file", () => {
  for (const [text, expected] of [["how do loops work?", /repeats some code/], ["how do I center a div?", /place-items: center/], ["how do I make a table?", /<table>/]] as const) {
    const plan = makePlan(text, "index.html");
    assert.ok(plan.kind === "say");
    assert.match(plan.text, expected);
  }
});

test("details in the request are used", () => {
  const d = readDetails('a page called "Star & Co" with a menu with Home, Our Planets and Stars, a quiz and a footer');
  assert.equal(d.title, "Star & Co");
  assert.deepEqual(d.items, ["Home", "Our Planets", "Stars"]);
  assert.match(d.rest, /quiz and a footer/);
  assert.deepEqual(readDetails("add a link to example.org").items, []);
});

test("every page part makes a page whose scripts are valid and can sit together", () => {
  let page = newPage("Everything");
  for (const topic of PAGE_TOPICS) {
    const part = topic.make(readDetails("x"));
    assert.ok(part.html.includes(topic.mark), topic.id);
    page = addPart(page, part, topic.place);
  }
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of page.matchAll(/getElementById\("([^"]+)"\)/g)) assert.ok(ids.includes(id), id);
  new Script([...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n"));
  assert.ok(page.indexOf('class="navbar"') < page.indexOf('class="hero"'));
});

test("every JavaScript function runs", () => {
  const results: Record<string, unknown> = {};
  for (const topic of FUNCTION_TOPICS) {
    const out: unknown[] = [];
    new Script(writeFunction(topic, readDetails(""), "js", true)).runInNewContext({ console: { log: (x: unknown) => out.push(x) } });
    results[topic.id] = topic.id === "loop" ? out.length : typeof out[0] === "object" ? JSON.stringify(out[0]) : out[0];
  }
  const { hello, sum, average, largest, smallest, sort, even, odd, reverse, palindrome, factorial, fibonacci, prime, vowels, words, unique, celsius, fahrenheit, leap, email, loop } = results;
  assert.deepEqual(
    [hello, sum, average, largest, smallest, sort, even, odd, reverse, palindrome, factorial, fibonacci, prime, vowels, words, unique, celsius, fahrenheit, leap, email, loop],
    ["Hello, world!", 6, 8, 9, 3, "[1,2,3]", "[2,4]", "[1,3]", "olleh", true, 120, "[0,1,1,2,3,5,8,13,21,34]", true, 4, 3, "[1,2,3]", 100, 212, true, true, 10],
  );
});

test("the chat builds and changes files with no key", async () => {
  const first = await talk("Make a page about space with a navbar with Home, Planets and Stars, a quiz and a footer");
  assert.deepEqual(first.paths, ["index.html"]);
  let page = (await files.read("index.html"))!;
  for (const part of ["<title>Space</title>", "<h1>Space</h1>", '<a href="#">Planets</a>', 'id="quiz"', "<footer>"]) assert.ok(page.includes(part), part);

  await talk("make the heading blue", "index.html");
  page = (await files.read("index.html"))!;
  assert.match(page, /h1 \{\n\s+color: blue;\n\s+\}\n\s+<\/style>/);

  const again = await talk("add a footer", "index.html");
  assert.deepEqual(again.paths, []);
  assert.match(again.said, /already has a footer/);

  const second = await talk("make a page about cats");
  assert.deepEqual(second.paths, ["cats.html"]);
  const py = await talk("write a python function that counts vowels");
  assert.deepEqual(py.paths, ["main.py"]);
  assert.match((await files.read("main.py"))!, /^def count_vowels/);
});

test("the user's words can't become code", async () => {
  await talk('add a button that says "<img src=x onerror=alert(1)>" and "</script><script>alert(2)</script>"');
  const page = (await files.read("index.html"))!;
  assert.ok(!page.includes("<img") && !page.includes("<script>alert"));
});

test("it says so when it can't help", async () => {
  for (const [text, expected] of [["refactor my database layer", /^I can add things to a file, but I can't fix/], ["add a hologram", /^I don't know how to build that one/]] as const) {
    const { said, paths } = await talk(text);
    assert.match(said, expected);
    assert.deepEqual(paths, []);
  }
});

test("gaps are filled, and unknown ones are left alone", async () => {
  await files.write("a.js", "// @ai: sort users by age, highest first\nconst x = 1;\n", undefined);
  const { proposal } = (await run("fill", { path: "a.js" })) as { proposal: Proposal };
  await run("decide", { id: proposal.id, accept: true });
  const text = (await files.read("a.js"))!;
  assert.match(text, /^function sortList[\s\S]*if \(a\.age < b\.age\) return 1;[\s\S]*\nconst x = 1;\n$/);
  assert.equal(fillFor("do something clever", "a.js"), undefined);
});

test("a repeated edit is finished only where it clearly fits", async () => {
  const examples = [
    { before: "var a = 1;", after: "const a = 1;" },
    { before: "var b = 2;", after: "const b = 2;" },
  ];
  assert.equal(repeatEdit(examples, "  var c = 3;"), "  const c = 3;");
  assert.equal(repeatEdit(examples, "let variable = 3;"), undefined);
  assert.equal(repeatEdit([{ before: "a()", after: "a();" }, { before: "b()", after: "b();" }], "c()"), "c();");
  await files.write("v.js", "const a = 1;\nconst b = 2;\nvar c = 3;\n", undefined);
  const { proposal } = (await run("finish", { path: "v.js", examples, lines: [{ line: 2, text: "var c = 3;" }] })) as { proposal: Proposal };
  assert.deepEqual(proposal.hunks[0].newLines, ["const c = 3;"]);
});
