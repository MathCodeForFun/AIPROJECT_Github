import { linkedFile, runKind } from "../core/run";
import { isSecretFile } from "../core/secrets";
import { api } from "./api";
import { $, el } from "./dom";

const MAX_LINES = 500;

let frame: HTMLIFrameElement | undefined;
let lines = 0;
/** Goes up with every run, so a late answer from an earlier one is ignored. */
let current = 0;

function print(text: string, level = "log") {
  if (lines > MAX_LINES) return;
  const out = $("console");
  const atEnd = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
  out.append(el("div", { class: level }, lines++ < MAX_LINES ? text : "There is more output than can be shown."));
  out.hidden = false;
  if (atEnd) out.scrollTop = out.scrollHeight;
}

window.addEventListener("message", ({ source, data }) => {
  // The text comes from the user's code, so it is only ever shown as text.
  if (!frame || source !== frame.contentWindow || typeof data?.text !== "string") return;
  print(data.text, ["warn", "error"].includes(data.handoff) ? data.handoff : "log");
});

function clear(title: string) {
  stopRun();
  lines = 0;
  $("console").replaceChildren();
  $("console").hidden = true;
  $("output-title").textContent = title;
  $("output").hidden = false;
}

/** Removing the page the code runs in stops the code. */
function stopRun() {
  current++;
  frame?.remove();
  frame = undefined;
}

export function closeRun() {
  stopRun();
  $("output").hidden = true;
}

/** Runs a saved file. */
export async function runFile(path: string) {
  const kind = runKind(path);
  if (!kind) return;
  clear(path);
  const mine = current;
  const { text } = await api<{ text: string }>("read", { path });
  const message = kind === "page" ? { html: await withLinkedFiles(path, text) } : { html: "<!DOCTYPE html><body></body>", script: named(text, path) };
  if (mine !== current) return;
  const preview = el("iframe", { title: `Preview of ${path}`, sandbox: "allow-scripts allow-forms allow-modals", src: "/run.html", class: kind });
  preview.addEventListener("load", () => preview.contentWindow?.postMessage(message, "*"), { once: true }); // A sandboxed page has no address to name here.
  frame = preview;
  $("output-head").after(preview);
  if (kind === "script") print("Running. Anything the code prints with console.log appears here.", "note");
}

/** Lets error messages name the file they came from. */
const named = (code: string, path: string) => `${code}\n//# sourceURL=${encodeURI(path)}`;

/** The preview can't read the project, so the page's own scripts and styles are put into it. */
async function withLinkedFiles(path: string, html: string): Promise<string> {
  const page = new DOMParser().parseFromString(html, "text/html");
  const include = async (node: Element, attribute: string, type: string) => {
    const file = linkedFile(path, node.getAttribute(attribute)!);
    if (!file || isSecretFile(file)) return;
    const found = await api<{ text: string }>("read", { path: file }).catch(() => undefined);
    if (!found) return; // The preview reports that it couldn't load.
    const text = type === "text/javascript" ? named(found.text, file) : found.text;
    node.setAttribute(attribute, `data:${type};charset=utf-8,${encodeURIComponent(text)}`);
  };
  await Promise.all([
    ...[...page.querySelectorAll("script[src]")].map((node) => include(node, "src", "text/javascript")),
    ...[...page.querySelectorAll('link[rel~="stylesheet" i][href]')].map((node) => include(node, "href", "text/css")),
  ]);
  return (page.doctype ? "<!DOCTYPE html>\n" : "") + page.documentElement.outerHTML;
}
