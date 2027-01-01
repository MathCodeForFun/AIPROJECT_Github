import { findColor } from "./language";

/** Turns requests such as "make the heading blue and centered" into CSS. */

const TARGETS: [RegExp, string][] = [
  [/\b(?:sub-?headings?|subtitles?)\b/, "h2"],
  [/\b(?:headings?|titles?|headlines?)\b/, "h1"],
  [/\bbuttons?\b/, "button"],
  [/\b(?:paragraphs?)\b/, "p"],
  [/\blinks?\b/, "a"],
  [/\b(?:images?|pictures?|photos?)\b/, "img"],
  [/\b(?:nav(?:igation)?[\s-]?bar|nav|menu)\b/, "nav"],
  [/\bfooters?\b/, "footer"],
  [/\btables?\b/, "table"],
  [/\b(?:inputs?|text ?box(?:es)?)\b/, "input"],
  [/\blists?\b/, "li"],
  [/\b(?:divs?|box(?:es)?)\b/, "div"],
  [/\b(?:page|body|website|site|background|everything)\b/, "body"],
];
const FONTS = ["Arial", "Georgia", "Verdana", "Courier New", "Times New Roman", "Trebuchet MS", "Comic Sans MS"];

export interface Style {
  selector: string;
  rules: string[];
}

export function findStyles(text: string): Style[] {
  const found = new Map<string, string[]>();
  let selector: string | undefined;
  for (const clause of text.toLowerCase().split(/,|;|\.(?!\d)|\band\b|\bwith\b|\bthen\b/)) {
    // An exact selector wins, such as .card or #logo. "#fff" is a colour.
    const exact = /(?:^|\s)([.#][a-z][\w-]*)/.exec(clause)?.[1];
    const named = exact && exact !== findColor(exact) ? exact : TARGETS.find(([word]) => word.test(clause))?.[1];
    selector = named ?? selector;
    const on = selector ?? "body";
    const rules: string[] = [];
    const size = /(\d+(?:\.\d+)?)\s*(px|rem|em|%|pt|vh|vw)?/.exec(clause.replace(/#[0-9a-f]{3,6}\b/g, ""));
    const length = (fallback: string) => (size ? `${size[1]}${size[2] ?? "px"}` : fallback);
    const color = findColor(clause);

    if (/\bborder\b/.test(clause)) rules.push(`border: ${length("1px")} solid ${color ?? "currentcolor"};`);
    else if (color) rules.push(/\b(?:text|font|letters?|words?|writing)\b/.test(clause) || (!/\bback/.test(clause) && ["h1", "h2", "p", "a", "li"].includes(on)) ? `color: ${color};` : `background: ${color};`);
    else if (/\bdark(?:er)?\b(?! (?:mode|theme))/.test(clause) && on === "body") rules.push("background: #16191c;", "color: #eee;");
    if (/\b(?:bold|bolder)\b/.test(clause)) rules.push("font-weight: bold;");
    if (/\bitalics?\b/.test(clause)) rules.push("font-style: italic;");
    if (/\bunderlined?\b/.test(clause)) rules.push(/\b(?:no|remove|without)\b/.test(clause) ? "text-decoration: none;" : "text-decoration: underline;");
    if (/\b(?:center|centre|middle)(?:ed|d)?\b/.test(clause)) rules.push(...(on === "img" || on === "button" ? ["display: block;", "margin: 0 auto;"] : on === "div" ? ["display: grid;", "place-items: center;"] : ["text-align: center;"]));
    if (/\bround(?:ed|er)?\b|\bcorners?\b/.test(clause)) rules.push(`border-radius: ${length("8px")};`);
    if (/\bshadows?\b/.test(clause)) rules.push("box-shadow: 0 2px 8px rgb(0 0 0 / 0.25);");
    if (/\bpadding\b|\bspace inside\b/.test(clause)) rules.push(`padding: ${length("16px")};`);
    if (/\bmargin\b|\bspace (?:around|outside)\b/.test(clause)) rules.push(`margin: ${length("16px")};`);
    if (/\b(?:width|wide)\b/.test(clause) && size) rules.push(`width: ${length("")};`);
    if (/\b(?:height|tall|high)\b/.test(clause) && size) rules.push(`height: ${length("")};`);
    if (/\b(?:bigger|larger|big|large)\b/.test(clause)) rules.push(on === "img" ? "width: 100%;" : "font-size: 1.5em;");
    else if (/\b(?:smaller|small)\b/.test(clause)) rules.push(on === "img" ? "width: 50%;" : "font-size: 0.8em;");
    else if (/\b(?:font|text|letters?)\b.*\bsize\b|\bsize\b|\b(?:font|text)\b/.test(clause) && size) rules.push(`font-size: ${length("")};`);
    if (/\b(?:uppercase|all caps)\b/.test(clause)) rules.push("text-transform: uppercase;");
    const font = FONTS.find((name) => clause.includes(name.toLowerCase().replace(/ (?:ms|new)$/, "")));
    if (font) rules.push(`font-family: ${/ /.test(font) ? `"${font}"` : font}, ${font === "Courier New" ? "monospace" : /Georgia|Times/.test(font) ? "serif" : "sans-serif"};`);
    if (rules.length) found.set(on, [...(found.get(on) ?? []), ...rules]);
  }
  return [...found].map(([on, rules]) => ({ selector: on, rules: [...new Set(rules)] }));
}

export const writeStyles = (styles: Style[]) => styles.map(({ selector, rules }) => `${selector} {\n${rules.map((rule) => `  ${rule}`).join("\n")}\n}`).join("\n");
