/** Simple language processing for the Code Builder: finds what a plain-English request is about, and the details in it. */

export interface Topic {
  id: string;
  /** Short ways to ask for it. The model learns from these, and findTopics matches them word by word. */
  phrases: string[];
  /** Other topics that are already part of this one, such as the button in a to-do list. */
  covers?: string[];
}

export interface Details {
  text: string;
  /** Words in quotes, which are used exactly as they are. */
  quotes: string[];
  numbers: number[];
  color?: string;
  /** What a page is called or about. */
  title?: string;
  /** A list the user gave, such as the links in a menu. */
  items: string[];
}

export const COLORS = "aqua beige black blue brown coral crimson cyan gold gray green grey indigo ivory khaki lavender lime magenta maroon navy olive orange orchid pink plum purple red salmon silver tan teal tomato turquoise violet white yellow".split(" ");
/** Shades that CSS has a name for. */
const SHADES = new Set("lightblue lightgreen lightgray lightgrey lightpink lightyellow lightcyan lightcoral lightsalmon darkblue darkgreen darkred darkgray darkgrey darkorange darkcyan darkmagenta darkviolet darkorchid darkkhaki darksalmon darkturquoise".split(" "));

/** Removes endings, so "sorting", "sorted" and "sorts" count as the same word. */
export function stem(word: string): string {
  let s = word;
  if (s.length > 4) s = s.replace(/ies$/, "y").replace(/(?:ing|ed)$/, "");
  if (s.length > 3) s = s.replace(/([^s])e?s$/, "$1");
  return s.replace(/([^aeiou])\1$/, "$1").replace(/e$/, "");
}

const spelling = (text: string) =>
  text
    .toLowerCase()
    .replace(/to[\s-]+do\b/g, "todo")
    .replace(/e-mail/g, "email")
    .replace(/pop[\s-]?up/g, "popup")
    .replace(/nav(?:igation)?[\s-]?bar/g, "navbar")
    .replace(/drop[\s-]?down/g, "dropdown")
    .replace(/\b(?:log|sign)[\s-]?in\b/g, "login")
    // Only a request for any game at all. A game it doesn't know must not become this one.
    .replace(/\b(a (?:(?:simple|small|fun|little) )?)game\b(?! (?:of|like|where|about|called|with))/g, "$1guessing game")
    .replace(/web[\s-]?(page|site)/g, "$1");

export const words = (text: string) => spelling(text).match(/[a-z0-9]+/g) ?? [];

/** Whether two words differ by one typing mistake. */
export function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

export interface Found<T> {
  topic: T;
  /** How many words matched, which says how sure the match is. */
  strength: number;
}

/** The topics a request mentions, in the order it mentions them. */
export function findTopics<T extends Topic>(text: string, topics: T[]): Found<T>[] {
  const known = new Set(topics.flatMap((t) => t.phrases.flatMap((p) => words(p).map(stem))));
  const said = words(text).map(stem).map((word) => (known.has(word) || word.length < 5 ? word : ([...known].find((k) => k.length >= 5 && nearly(word, k)) ?? word)));
  const found: { topic: T; used: string[]; at: number }[] = [];
  for (const topic of topics) {
    const best = topic.phrases
      .map((phrase) => [...new Set(words(phrase).map(stem))])
      .filter((phrase) => phrase.every((word) => said.includes(word)))
      .sort((a, b) => b.length - a.length)[0];
    if (best) found.push({ topic, used: best, at: Math.min(...best.map((word) => said.indexOf(word))) });
  }
  return found
    .filter((one) => !found.some((other) => other !== one && (other.topic.covers?.includes(one.topic.id) || (other.used.length > one.used.length && one.used.every((word) => other.used.includes(word))))))
    .sort((a, b) => a.at - b.at)
    .map(({ topic, used }) => {
      // Order settles "celsius to fahrenheit" against "fahrenheit to celsius".
      const places = used.map((word) => said.indexOf(word));
      return { topic, strength: used.length + (places.every((at, i) => !i || at > places[i - 1]) ? 0.5 : 0) };
    });
}

export function findColor(text: string): string | undefined {
  const hex = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(text);
  if (hex) return hex[0].toLowerCase();
  const found = new RegExp(`\\b(?:(light|dark)[\\s-]?)?(${COLORS.join("|")})\\b`, "i").exec(text);
  if (!found) return undefined;
  const [shade, color] = [found[1]?.toLowerCase() ?? "", found[2].toLowerCase()];
  return SHADES.has(shade + color) ? shade + color : color;
}

const withoutArticle = (text: string) => text.trim().replace(/^(?:and\s+)?/i, "").replace(/[.!?]+$/, "").trim();

/** Takes a list out of the request, such as "Home, About and Contact" from "a menu with Home, About and Contact". */
function takeItems(text: string): { items: string[]; rest: string } {
  const start = /\b(?:navbar|nav|navigation(?:[\s-]?bar)?|menu|links?|list|columns?|tabs?|items?|options?)\b[^,.:]{0,20}?(?::|\b(?:with|of|for|to|containing|called|named)\b)\s*(?:the\s+)?(?:(?:links?|items?|columns?|tabs?|options?)\s*(?:to|for|called|named|:)?\s+)?/i.exec(text);
  if (!start) return { items: [], rest: text };
  const from = start.index + start[0].length;
  const items: string[] = [];
  let used = from;
  for (const part of text.slice(from).matchAll(/(.+?)(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*|[.;!?](?:\s+|$)|$)/gi)) {
    const item = withoutArticle(part[1]);
    // "a footer" is another thing to build, not an item in the list.
    if (!item || /^(?:an?|the|my|some|then|make|add|put)\s/i.test(item) || item.split(/\s+/).length > 4) break;
    items.push(item);
    used = from + part.index + part[0].length;
  }
  return items.length < 2 ? { items: [], rest: text } : { items, rest: `${text.slice(0, from)} ${text.slice(used)}` };
}

export function readDetails(request: string): Details & { rest: string } {
  const quotes: string[] = [];
  const unquoted = request.replace(/"([^"]+)"|“([^”]+)”/g, (_, a, b) => (quotes.push((a ?? b).trim()), " "));
  const { items, rest } = takeItems(unquoted);
  const about = /\b(?:called|titled|named|about|for)\s+(?:my\s+|an?\s+|the\s+)?([a-z0-9][\w' -]*?)(?=\s+(?:with|that|which|and|using|in)\b|[,.!?:;]|$)/i.exec(rest);
  return {
    text: request,
    quotes,
    numbers: (rest.match(/-?\b\d+(?:\.\d+)?/g) ?? []).map(Number),
    color: findColor(rest),
    title: quotes[0] ?? (about && !/^(?:\d|(?:me|you|us|it|this|that)$)/i.test(about[1]) ? about[1] : undefined),
    items: items.map((item) => item.replace(/["“”]/g, "")),
    rest,
  };
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** The user's own words go into the page as text, never as code. */
export const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
