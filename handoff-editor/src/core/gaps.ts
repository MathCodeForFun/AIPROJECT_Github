import { normalizeEol } from "./diff";

/**
 * A place the user marked for the AI. Two forms, in any common comment style:
 *
 *   // @ai: sort these by date            (the line is replaced by code)
 *
 *   // @ai-start: validate the input      (only the lines between are replaced,
 *   // @ai-end                             so the gap can be filled again later)
 */
export interface Gap {
  id: number;
  instruction: string;
  indent: string;
  /** 0-based line of the marker. */
  markerLine: number;
  /** Lines the AI may replace: from `start` up to, not including, `end`. */
  start: number;
  end: number;
}

const OPEN = String.raw`^(\s*)(?:\/\/|#|--|;+|%|<!--|\/\*|\{\/\*)\s*`;
const CLOSE = String.raw`\s*(?:-->|\*\/\}?)?\s*$`;
const SINGLE = new RegExp(`${OPEN}@ai:\\s*(.+?)${CLOSE}`);
const START = new RegExp(`${OPEN}@ai-start:\\s*(.+?)${CLOSE}`);
const END = new RegExp(`${OPEN}@ai-end\\b.*$`);

export class GapError extends Error {}

export function findGaps(text: string): Gap[] {
  const lines = normalizeEol(text).split("\n");
  const gaps: Gap[] = [];
  for (let i = 0; i < lines.length; i++) {
    const single = SINGLE.exec(lines[i]);
    if (single) {
      gaps.push({ id: gaps.length, instruction: single[2], indent: single[1], markerLine: i, start: i, end: i + 1 });
      continue;
    }
    const block = START.exec(lines[i]);
    if (!block) continue;
    let end = i + 1;
    while (end < lines.length && !END.test(lines[end])) {
      if (START.test(lines[end])) throw new GapError(`The @ai-start on line ${i + 1} has no @ai-end before the next @ai-start.`);
      end++;
    }
    if (end === lines.length) throw new GapError(`The @ai-start on line ${i + 1} has no matching @ai-end.`);
    gaps.push({ id: gaps.length, instruction: block[2], indent: block[1], markerLine: i, start: i + 1, end });
    i = end;
  }
  return gaps;
}

/** Shifts code so its least-indented line sits at `indent`. */
export function reindent(code: string, indent: string): string[] {
  const lines = normalizeEol(code).replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "").split("\n");
  const used = lines.filter((l) => l.trim());
  if (!used.length) return [];
  const common = Math.min(...used.map((l) => /^[ \t]*/.exec(l)![0].length));
  return lines.map((l) => (l.trim() ? indent + l.slice(common) : ""));
}

/**
 * Builds the new file from the user's own lines plus the fills. Lines outside
 * the gaps are copied across, so a fill has no way to change them.
 */
export function fillGaps(text: string, gaps: Gap[], fills: Map<number, string>): string {
  const lines = normalizeEol(text).split("\n");
  const out: string[] = [];
  let at = 0;
  for (const gap of gaps) {
    const code = fills.get(gap.id);
    if (code === undefined) continue;
    if (/@ai(?::|-start|-end)/.test(code)) throw new GapError("The AI's answer contained a gap marker, so it was not used.");
    out.push(...lines.slice(at, gap.start), ...reindent(code, gap.indent));
    at = gap.end;
  }
  return [...out, ...lines.slice(at)].join("\n");
}
