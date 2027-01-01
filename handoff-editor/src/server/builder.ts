import { definedName, FUNCTION_TOPICS, FunctionTopic, Language, writeFunction } from "../core/builder/functions";
import { capital, Details, findTopics, readDetails, slug, Topic } from "../core/builder/language";
import { addCss, addPart, asSnippet, newPage, PAGE_TOPICS, PageTopic } from "../core/builder/page";
import { classifier } from "../core/builder/model";
import { findStyles, Style, writeStyles } from "../core/builder/styles";
import type { Message, MessageParam } from "./ai";

/**
 * The Code Builder. A small machine learning model works out what a request is about, and then ready-made code is put
 * together to match. It answers in the same form as the big models, so the chat treats it like one. Nothing leaves the computer.
 */

const HELP = `I can build these:
- **Page parts:** ${PAGE_TOPICS.map((t) => t.name.replace(/^an? /, "")).join(", ")}
- **Styles:** colors, sizes, fonts, borders, spacing and centering
- **Functions in JavaScript or Python:** sort a list, find an average, check for a prime number, count words and more

Try "make a page about space with a navbar with Home, Planets and Stars, a quiz and a footer", "make the heading blue and centered", or "write a function that reverses text".

I'm a small model that learned to recognize requests, and I answer them with ready-made code. I can't fix bugs or write something completely new. For that, choose another model in **Settings**.`;

const IDEAS: (Topic & { text: string })[] = [
  { id: "variable", phrases: ["variable", "let const"], text: "A **variable** is a name for a value, so you can use it later. In JavaScript, use `const` if it never changes and `let` if it does:\n```\nconst name = \"Sam\";\nlet score = 0;\nscore = score + 1;\n```" },
  { id: "function", phrases: ["function"], text: "A **function** is a named set of steps you can run whenever you like. The values you give it are its parameters, and `return` sends back a result:\n```\nfunction double(number) {\n  return number * 2;\n}\ndouble(4); // 8\n```" },
  { id: "loop", phrases: ["loop", "for loop", "while loop"], text: "A **loop** repeats some code. This one runs five times, with `i` going from 1 to 5:\n```\nfor (let i = 1; i <= 5; i++) {\n  console.log(i);\n}\n```" },
  { id: "array", phrases: ["array"], text: "An **array** is a list of values in order. Positions are counted from 0:\n```\nconst colors = [\"red\", \"green\"];\ncolors[0];           // \"red\"\ncolors.push(\"blue\"); // adds one\n```" },
  { id: "object", phrases: ["object"], text: "An **object** keeps related values together, each with a name:\n```\nconst pet = { name: \"Rex\", age: 3 };\npet.name; // \"Rex\"\n```" },
  { id: "if", phrases: ["if statement", "if else", "condition"], text: "An **if statement** runs code only when something is true:\n```\nif (score > 10) {\n  console.log(\"You win!\");\n} else {\n  console.log(\"Keep going.\");\n}\n```" },
  { id: "event", phrases: ["event", "event listener", "click event"], text: "An **event** is something that happens on the page, such as a click. `addEventListener` runs your function when it does:\n```\nbutton.addEventListener(\"click\", function () {\n  console.log(\"Clicked!\");\n});\n```" },
  { id: "flexbox", phrases: ["flexbox", "flex"], text: "**Flexbox** lays things out in a row or column. Put it on the element around them:\n```\n.row {\n  display: flex;\n  gap: 12px;\n  justify-content: center;\n}\n```" },
  { id: "class", phrases: ["class id", "css class", "class attribute", "css selector"], text: "A **class** can be on many elements, and CSS finds it with a dot. An **id** belongs to one element, and CSS finds it with a hash:\n```\n.card { padding: 16px; }\n#logo { width: 80px; }\n```" },
  { id: "html", phrases: ["html"], text: "**HTML** says what is on a page: headings, paragraphs, links, pictures. CSS styles it, and JavaScript makes it do things." },
  { id: "css", phrases: ["css"], text: "**CSS** says how a page looks. Each rule picks some elements and sets their style:\n```\nh1 {\n  color: blue;\n}\n```" },
  { id: "javascript", phrases: ["javascript"], text: "**JavaScript** makes a page do things, such as reacting to clicks, doing sums or changing what's shown." },
];

// ---- Understanding the request ----

type Plan =
  | { kind: "say"; text: string }
  | { kind: "page"; topics: PageTopic[]; details: Details; fresh: boolean }
  | { kind: "style"; styles: Style[] }
  | { kind: "function"; topic: FunctionTopic; details: Details; language: Language };

const QUESTION = /^\s*(?:(?:can|could) you (?:explain|tell)|what|why|when|how|explain|tell me|show me how|describe)\b/i;
const MAKES_NEW = /\b(?:make|create|build|write|generate|start|design|code|need|want)\b.*\b(?:an?|new)\b[^,.]*\b(?:page|website|site|web ?page|web ?site|homepage|portfolio|blog)\b/i;

/** Asks to change or remove something, which needs an understanding of the file that this doesn't have. */
const CHANGES = /^(?:(?!\b(?:add|make|create|build|write|insert)\b)[\s\S])*?\b(?:remove|delete|get rid|take (?:out|away)|don't|do not|hide|fix|debug|change|replace|rename|move|refactor|improve)\b/i;
const BROKEN = /\b(?:doesn't|does not|isn't|is not|won't|not working|broken|error|bug)\b/i;

/** Languages it can't write. The first few are also ordinary words, so they only count next to a word about code. */
const OTHER_LANGUAGE = /\b(?:in|using|with) (c\+\+|c#|c|r|go|rust|ruby|swift|dart|scala|java|sql|php|kotlin|typescript|perl)(?![\w+#])(?! ?script)|\b(c|r|go|rust|ruby|swift|dart|scala|java|sql|php|kotlin|typescript|perl|bash|matlab) (?:functions?|programs?|code|scripts?|class|classes|query|queries|table|loops?|method)\b|\b(java|sql|php|kotlin|typescript|golang|matlab|mysql)\b|(c\+\+|c#)/i;
const OTHER_FILE = /\.(?:java|sql|php|c|h|cpp|cc|hpp|cs|ts|tsx|jsx|kt|go|rs|rb|swift|r|dart|scala|pl|sh|lua|m)$/i;
const SPELLED: Record<string, string> = { sql: "SQL", php: "PHP", mysql: "MySQL", typescript: "TypeScript", golang: "Go", matlab: "MATLAB" };

const SURE = 0.5;
const UNSURE = 0.2;

/** The topics the model recognizes, in the order the request mentions them. */
function recognize<T extends Topic>(request: string, topics: T[], least = SURE) {
  const found = classifier()
    .guess(request)
    .flatMap(({ id, chance, at }) => {
      const topic = topics.find((t) => t.id === id);
      return topic && chance >= least ? [{ topic, chance, at }] : [];
    });
  return found.filter((one) => !found.some((other) => other.topic.covers?.includes(one.topic.id))).sort((a, b) => a.at - b.at);
}

export function makePlan(request: string, openFile = ""): Plan {
  if (/^\s*(?:hi|hello|hey|help|thanks|thank you)\b[\s\w]{0,12}[.!?]*\s*$/i.test(request)) return { kind: "say", text: HELP };
  const { rest, ...details } = readDetails(request);
  const asked = QUESTION.test(request);
  const pages = recognize(rest, PAGE_TOPICS);
  const functions = recognize(rest, FUNCTION_TOPICS);
  const strongest = (found: { chance: number }[]) => Math.max(0, ...found.map((f) => f.chance));
  const isCode = /\b(?:functions?|javascript|python|js|loop|method|algorithm)\b/i.test(rest) || (/\.(?:m?js|py)$/i.test(openFile) && !/\b(?:page|html|website|site)\b/i.test(rest));
  const language: Language = /\bpython\b|\.py\b/i.test(request) || (/\.py$/i.test(openFile) && !/\b(?:javascript|js)\b/i.test(request)) ? "py" : "js";

  if (BROKEN.test(rest.replace(/’/g, "'")) || (CHANGES.test(rest.replace(/’/g, "'")) && !asked && !findStyles(rest).length && !functions.some((f) => f.topic.id === "unique"))) {
    return { kind: "say", text: "I can add things to a file, but I can't fix, change or remove what's already there. You can edit it by hand, or choose another model in **Settings**.\n\nSend \"help\" to see what I can build." };
  }
  if (asked && !/\b(?:make|build|create|write|add|code|put|get|how (?:do|can|would|should) (?:i|you|we)|how to)\b/i.test(rest)) {
    const idea = findTopics(rest, IDEAS)[0];
    if (idea) return { kind: "say", text: idea.topic.text };
  }
  const fresh = MAKES_NEW.test(rest);
  const other = OTHER_LANGUAGE.exec(rest);
  const unknown = other && (!fresh || other[1]) ? (other[1] ?? other[2] ?? other[3] ?? other[4]) : undefined;
  if (unknown || (isCode && OTHER_FILE.test(openFile) && !/\b(?:javascript|js|python)\b/i.test(rest))) {
    const name = unknown ? (SPELLED[unknown.toLowerCase()] ?? capital(unknown)) : "the language of this file";
    return { kind: "say", text: `I can't write ${name}. I only know HTML, CSS, JavaScript and Python.\n\nFor other languages, choose another model in **Settings**.` };
  }
  const styles = findStyles(rest);
  if (styles.length && !isCode && (asked || !/\b(?:add|create|build|insert|generate|put|an?)\b/i.test(rest.replace(/\badd (?:a |some )?(?:border|shadow|padding|margin|space)/gi, "").replace(/\b(?:a|an) (?=(?:border|shadow|bit|little|light|dark|bigger|larger|smaller))/gi, "")))) {
    return asked ? { kind: "say", text: `You can do that with this CSS:\n\`\`\`\n${writeStyles(styles)}\n\`\`\`` } : { kind: "style", styles };
  }
  if (functions.length && !fresh && (isCode || strongest(functions) > strongest(pages))) {
    const topic = [...functions].sort((a, b) => b.chance - a.chance)[0].topic;
    if (asked) return { kind: "say", text: `Here's a way to write code that ${topic.does}:\n\`\`\`\n${writeFunction(topic, details, language, true)}\n\`\`\`` };
    return { kind: "function", topic, details, language };
  }
  if (pages.length && asked) {
    const { topic } = pages[0];
    return { kind: "say", text: `${topic.about.replace(/<([^>]+)>/g, "`<$1>`")}\n\nHere is ${topic.name}:\n\`\`\`\n${asSnippet(topic.make(details))}\n\`\`\`\nTo put it in your file, say "add ${topic.name}".` };
  }
  if (fresh) {
    const named = pages.map((p) => p.topic);
    const wanted = named.length ? named : PAGE_TOPICS.filter((t) => ["navbar", "cards", "footer"].includes(t.id));
    const hero = PAGE_TOPICS.find((t) => t.id === "hero")!;
    return { kind: "page", topics: wanted.includes(hero) ? wanted : [hero, ...wanted], details, fresh: true };
  }
  if (pages.length && (!isCode || !/\.(?:m?js|py)$/i.test(openFile))) return { kind: "page", topics: pages.map((p) => p.topic), details, fresh: false };
  const idea = findTopics(rest, IDEAS)[0];
  if (asked && idea) return { kind: "say", text: idea.topic.text };
  const [maybe] = [...recognize(rest, PAGE_TOPICS, UNSURE), ...recognize(rest, FUNCTION_TOPICS, UNSURE)].sort((a, b) => b.chance - a.chance);
  if (maybe) {
    const { topic } = maybe;
    return { kind: "say", text: `I'm not sure what you mean. Did you want ${"name" in topic ? `${topic.name}? If so, say "add ${topic.name}"` : `code that ${topic.does}? If so, say "write a function that ${topic.does}"`}.\n\nSend "help" to see everything I can build.` };
  }
  return { kind: "say", text: `I don't know how to build that one.\n\n${HELP}` };
}

// ---- Choosing and changing a file ----

function chooseFile(plan: Plan, request: string, openFile: string, files: string[]): string {
  const named = /(?:^|[\s"'`(])((?:[\w-]+\/)*[\w-]+\.(html?|css|m?js|py))\b/i.exec(request)?.[1];
  const fits = (file: string) => (plan.kind === "page" ? /\.html?$/i : plan.kind === "style" ? /\.(?:html?|css)$/i : plan.kind === "function" && plan.language === "py" ? /\.py$/i : /\.m?js$/i).test(file);
  if (named && fits(named)) return files.find((file) => file === named || file.endsWith(`/${named}`)) ?? named;
  if (plan.kind === "page" && plan.fresh) {
    if (!files.includes("index.html")) return "index.html";
    const name = slug(plan.details.title ?? "") || "page";
    let file = `${name}.html`;
    for (let i = 2; files.includes(file); i++) file = `${name}-${i}.html`;
    return file;
  }
  if (fits(openFile)) return openFile;
  if (plan.kind === "function") return plan.language === "py" ? "main.py" : "script.js";
  return plan.kind === "style" && !files.includes("index.html") ? "style.css" : "index.html";
}

/** What the file should become, and what to say about it. An unchanged text means there was nothing to do. */
function change(plan: Exclude<Plan, { kind: "say" }>, file: string, current: string | undefined): { text: string; say: string } {
  const end = (text: string) => text.replace(/\s*$/, text.trim() ? "\n\n" : "");
  if (plan.kind === "style") {
    const css = writeStyles(plan.styles);
    const text = /\.css$/i.test(file) ? `${end(current ?? "")}${css}\n` : addCss(current ?? newPage("My page"), css);
    return { text, say: `I wrote styles for ${plan.styles.map((s) => `\`${s.selector}\``).join(" and ")} in ${file}.` };
  }
  if (plan.kind === "function") {
    const name = definedName(writeFunction(plan.topic, plan.details, plan.language, false));
    if (name && new RegExp(`\\b(?:function|def|const|let|var) ${name}\\b`).test(current ?? "")) return { text: current!, say: `${file} already has something called \`${name}\`, so I left it alone.` };
    const code = writeFunction(plan.topic, plan.details, plan.language, true);
    return { text: `${end(current ?? "")}${code}\n`, say: `I wrote code in ${file} that ${plan.topic.does}.${plan.language === "js" ? " Accept it, then click **Run** to try it." : ""}` };
  }
  let text = current?.trim() ? current : newPage(plan.details.title ?? "My page");
  const added = plan.topics.filter((t) => !text.includes(t.mark));
  const skipped = plan.topics.filter((t) => text.includes(t.mark));
  const placed = [...added.filter((t) => t.place !== "top"), ...added.filter((t) => t.place === "top")];
  for (const topic of placed) text = addPart(text, topic.make(plan.details), topic.place);
  const notes = [
    added.length ? `I added ${listing(added.map((t) => t.name))} to ${file}.` : "",
    skipped.length ? `${file} already has ${listing(skipped.map((t) => t.name))}, so I left that alone.` : "",
    added.length === 1 ? added[0].about.replace(/<([^>]+)>/g, "`<$1>`") : "",
    added.length ? "Accept it, then click **Run** to try it." : "",
    added.some((t) => /gallery|image|slideshow/.test(t.id)) ? "Change the picture names, such as photo1.jpg, to your own pictures." : "",
  ];
  return { text, say: notes.filter(Boolean).join("\n\n") };
}

const listing = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// ---- Answering like a model ----

const say = (text: string) => ({ content: [{ type: "text", text, citations: null }], stop_reason: "end_turn" }) as unknown as Message;
const use = (name: string, input: object) => ({ content: [{ type: "tool_use", id: `builder_${crypto.randomUUID()}`, name, input }], stop_reason: "tool_use" }) as unknown as Message;

/** One step: look at the file list, read the file, write it, then report. Each step is worked out from the chat so far. */
function nextStep(messages: MessageParam[]): Message {
  const start = messages.findLastIndex((m) => m.role === "user" && typeof m.content === "string");
  const [, editor, request] = /^<editor>\n([\s\S]*?)\n<\/editor>\n\n([\s\S]*)$/.exec(String(messages[start]?.content)) ?? ["", "", ""];
  const openFile = /^Open file: (.+)\.$/m.exec(editor)?.[1] ?? "";
  const plan = makePlan(request, openFile);
  if (plan.kind === "say") return say(plan.text);

  const blocks = messages.slice(start + 1).flatMap((m) => (Array.isArray(m.content) ? m.content : []));
  const calls = blocks.flatMap((b) => (b.type === "tool_use" ? [b] : []));
  const results = blocks.flatMap((b) => (b.type === "tool_result" ? [b] : []));
  const result = results.at(-1);
  const answer = String(result?.content ?? "");
  const last = calls.at(-1);
  if (!last) return use("list_files", {});
  if (result?.is_error) return say(`I couldn't do that. ${answer}`);

  const write = (path: string, current: string | undefined) => {
    const next = change(plan, path, current);
    return next.text === current ? say(next.say) : use("write_file", { path, content: next.text });
  };
  if (last.name === "list_files") {
    const files = answer.split("\n");
    const path = chooseFile(plan, request, openFile, files);
    return files.includes(path) ? use("read_file", { path }) : write(path, undefined);
  }
  const { path } = last.input as { path: string };
  if (last.name === "read_file") return /^\[Lines \d+ to \d+ of \d+\]\n/.test(answer) ? say(`${path} is too long for me to change safely.`) : write(path, answer);
  const read = calls.find((c) => c.name === "read_file");
  return say(change(plan, path, read && String(results.find((r) => r.tool_use_id === read.id)?.content ?? "")).say);
}

/** Code for a marked gap, which goes into the middle of the user's file. */
export function fillFor(instruction: string, file: string): string | undefined {
  const plan = makePlan(instruction, file);
  const inCode = /\.(?:m?js|py)$/i.test(file);
  if (plan.kind === "function" && inCode) return writeFunction(plan.topic, plan.details, plan.language, false);
  if (plan.kind === "style") return /\.css$/i.test(file) ? writeStyles(plan.styles) : /\.html?$/i.test(file) ? `<style>\n${writeStyles(plan.styles)}\n</style>` : undefined;
  if (plan.kind === "page" && /\.html?$/i.test(file)) return plan.topics.map((t) => asSnippet(t.make(plan.details))).join("\n");
  return undefined;
}

/** Works out which words the user replaced, and makes the same replacement on another line. */
export function repeatEdit(examples: { before: string; after: string }[], line: string): string | undefined {
  const split = (text: string) => text.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const edits = examples.map(({ before, after }) => {
    const [a, b] = [split(before), split(after)];
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    return { old: a.slice(start, a.length - end).join(""), new: b.slice(start, b.length - end).join(""), atEnd: end === 0 };
  });
  const [first] = edits;
  if (!first || edits.some((e) => e.old !== first.old || e.new !== first.new || e.atEnd !== first.atEnd)) return undefined;
  if (!first.old) return first.atEnd && !line.endsWith(first.new) ? line + first.new : undefined;
  const parts = line.split(new RegExp(`(?<!\\w)${first.old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`));
  return parts.length === 2 ? parts.join(first.new) : undefined;
}

/** The gap and repeat-edit requests ask for JSON. Their wording is in chat.ts. */
function answerJson(content: string): object {
  const file = /^<file path="(.*)">$/m.exec(content)?.[1] ?? "";
  const tail = content.slice(content.lastIndexOf("\n</file>\n"));
  if (tail.includes("\nFill these gaps:\n")) {
    const gaps = [...tail.matchAll(/^Gap (\d+), marked on line \d+: (.*)$/gm)];
    return { fills: gaps.flatMap(([, id, instruction]) => (fillFor(instruction, file) ? [{ id: Number(id), code: fillFor(instruction, file) }] : [])) };
  }
  const [edits, offered = ""] = tail.split("\nLines that may need it (line number, then text):\n");
  const examples = [...edits.matchAll(/^Before: (.*)\nAfter: {2}(.*)$/gm)].map(([, before, after]) => ({ before, after }));
  return {
    lines: [...offered.matchAll(/^(\d+): (.*)$/gm)].flatMap(([, line, text]) => {
      const next = repeatEdit(examples, text);
      return next === undefined ? [] : [{ line: Number(line), new_text: next }];
    }),
  };
}

export function askBuilder({ messages, schema, onText }: { messages: MessageParam[]; schema?: unknown; onText?: (delta: string) => void }): Message {
  if (schema) return say(JSON.stringify(answerJson(String(messages[0].content))));
  const message = nextStep(messages);
  for (const block of message.content) if (block.type === "text") onText?.(block.text);
  return message;
}
