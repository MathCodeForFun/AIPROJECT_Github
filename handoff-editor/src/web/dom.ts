/** Small helpers for building the page. Text always goes in as text, never as HTML. */

type Child = Node | string;
type Props = Record<string, string | boolean | ((event: any) => void)>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "function") node.addEventListener(name, value);
    else if (typeof value === "boolean") node.toggleAttribute(name, value);
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Renders the little Markdown the chatbot uses: code blocks, lists, bold and inline code. */
export function markdown(text: string): Node[] {
  const out: Node[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; ) {
    const fence = /^\s*(`{3,})/.exec(lines[i]);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      i++;
      out.push(el("pre", {}, el("code", {}, body.join("\n"))));
      continue;
    }
    const bullet = /^\s*(?:[-*]|(\d+)[.)])\s+/;
    const first = bullet.exec(lines[i]);
    if (first) {
      const list = el(first[1] ? "ol" : "ul", first[1] ? { start: first[1] } : {});
      for (; i < lines.length && bullet.test(lines[i]); i++) list.append(el("li", {}, ...inline(lines[i].replace(bullet, ""))));
      out.push(list);
      continue;
    }
    const paragraph: string[] = [];
    for (; i < lines.length && lines[i].trim() && !/^\s*`{3}/.test(lines[i]) && !bullet.test(lines[i]); i++) paragraph.push(lines[i].replace(/^#+\s+/, ""));
    if (paragraph.length) out.push(el("p", {}, ...inline(paragraph.join(" "))));
    else i++;
  }
  return out;
}

function inline(text: string): Child[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part) => {
    if (/^`[^`]+`$/.test(part)) return el("code", {}, part.slice(1, -1));
    if (/^\*\*[^*]+\*\*$/.test(part)) return el("b", {}, part.slice(2, -2));
    return part;
  });
}

/** Asks for some values. Resolves to undefined if the user cancels. `submit` can refuse by throwing. */
export function ask(title: string, body: Node[], action: string, submit: (form: FormData) => Promise<void>): Promise<boolean> {
  const dialog = $<HTMLDialogElement>("dialog");
  const problem = el("p", { role: "alert", hidden: true });
  const go = el("button", {}, action);
  const form = el(
    "form",
    {
      submit: async (event: SubmitEvent) => {
        event.preventDefault();
        go.disabled = true;
        try {
          await submit(new FormData(form));
          dialog.close("ok");
        } catch (error) {
          problem.textContent = (error as Error).message;
          problem.hidden = false;
        } finally {
          go.disabled = false;
        }
      },
    },
    el("h2", {}, title),
    ...body,
    problem,
    el("div", { class: "row" }, el("button", { type: "button", class: "quiet", click: () => dialog.close("") }, "Cancel"), go),
  );
  dialog.returnValue = "";
  dialog.replaceChildren(form);
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true }));
}
