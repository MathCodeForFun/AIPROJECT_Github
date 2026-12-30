import { computeHunks, normalizeEol } from "./diff";

/** Spots the same hand edit made twice. Runs locally: nothing here calls the AI. */

export interface LineEdit {
  before: string;
  after: string;
}

export interface Offer {
  signature: string;
  examples: LineEdit[];
  /** 0-based lines that look like they still need the same edit. */
  candidates: number[];
}

/** More changed lines than this at once is a paste or a formatter, not hand editing. */
const MAX_LINES_PER_EDIT = 3;
const MEMORY = 12;

const tokenize = (line: string) => line.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|[\p{L}\p{N}_$]+|[^\s]/gu) ?? [];
const isWord = (token: string) => /^[\p{L}_$]/u.test(token);
const isValue = (token: string) => /^[\p{L}\p{N}_$"'`]/u.test(token);

interface Shape {
  signature: string;
  removedWords: string[];
  insertedWords: string[];
}

/** Describes an edit independently of the names in it: `a.x` -> `get(a)` equals `b.x` -> `get(b)`. */
export function describeEdit({ before, after }: LineEdit): Shape | undefined {
  const a = tokenize(before);
  const b = tokenize(after);
  if (!a.length || !b.length || a.join(" ") === b.join(" ")) return undefined;
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const removed = a.slice(head, a.length - tail);
  const inserted = b.slice(head, b.length - tail);

  const kept = [...new Set(removed.filter((t) => isValue(t) && inserted.includes(t)))];
  const generalize = (tokens: string[]) => tokens.map((t) => (kept.includes(t) ? `\u0000${kept.indexOf(t)}` : t)).join(" ");
  return {
    signature: `${generalize(removed)} => ${generalize(inserted)}`,
    removedWords: removed.filter((t) => isWord(t) && !kept.includes(t)),
    insertedWords: inserted.filter((t) => isWord(t) && !kept.includes(t)),
  };
}

function findCandidates(text: string, first: LineEdit, second: LineEdit, shape: Shape): number[] {
  let required = shape.removedWords;
  if (!required.length) {
    const other = new Set(tokenize(second.before));
    required = tokenize(first.before).filter((t) => isWord(t) && other.has(t));
  }
  if (!required.length) return [];
  const found: number[] = [];
  normalizeEol(text).split("\n").forEach((line, i) => {
    const tokens = new Set(tokenize(line));
    if (!required.every((t) => tokens.has(t))) return;
    const alreadyDone = shape.insertedWords.length > 0 && shape.insertedWords.every((t) => tokens.has(t));
    if (!alreadyDone) found.push(i);
  });
  return found;
}

export class EditMemory {
  private edits: LineEdit[] = [];
  private handled = new Set<string>();

  /** Records what changed between two pauses in typing. */
  observe(oldText: string, newText: string): Offer | undefined {
    const hunks = computeHunks(oldText, newText);
    const changed = hunks.reduce((n, h) => n + Math.max(h.oldLines.length, h.newLines.length), 0);
    if (changed > MAX_LINES_PER_EDIT) return undefined;

    for (const hunk of hunks) {
      if (hunk.oldLines.length !== hunk.newLines.length) continue;
      hunk.oldLines.forEach((before, i) => this.remember({ before, after: hunk.newLines[i] }));
    }
    return this.findRepeat(newText);
  }

  /** Stops offering an edit the user has already accepted or turned down. */
  markHandled(signature: string) {
    this.handled.add(signature);
  }

  private remember(edit: LineEdit) {
    // A pause halfway through one edit shows up as two, so join them again.
    const earlier = this.edits.findIndex((e) => e.after === edit.before);
    if (earlier >= 0) {
      const [first] = this.edits.splice(earlier, 1);
      edit = { before: first.before, after: edit.after };
    }
    if (edit.before === edit.after) return;
    this.edits.push(edit);
    if (this.edits.length > MEMORY) this.edits.shift();
  }

  private findRepeat(text: string): Offer | undefined {
    const latest = this.edits.at(-1);
    const shape = latest && describeEdit(latest);
    if (!latest || !shape || this.handled.has(shape.signature)) return undefined;
    const earlier = this.edits.slice(0, -1).reverse().find((e) => describeEdit(e)?.signature === shape.signature);
    if (!earlier) return undefined;
    const candidates = findCandidates(text, earlier, latest, shape);
    return candidates.length ? { signature: shape.signature, examples: [earlier, latest], candidates } : undefined;
  }
}
