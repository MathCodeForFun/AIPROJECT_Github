import { diffArrays } from "diff";

/** One separately reviewable change. Line numbers are 0-based. */
export interface Hunk {
  id: number;
  oldStart: number;
  oldLines: string[];
  newLines: string[];
  /** Unchanged lines around the change, used to find it again if the file moves. */
  before: string[];
  after: string[];
}

const CONTEXT = 3;

export const normalizeEol = (text: string) => text.replace(/\r\n?/g, "\n");

export function computeHunks(oldText: string, newText: string): Hunk[] {
  // An empty file counts as one blank line, which could match a blank line in the new text and split a new file in two.
  if (oldText === "" && newText !== "") return [{ id: 0, oldStart: 0, oldLines: [""], newLines: normalizeEol(newText).split("\n"), before: [], after: [] }];
  const parts = diffArrays(normalizeEol(oldText).split("\n"), normalizeEol(newText).split("\n"));
  const hunks: Hunk[] = [];
  let line = 0;
  let lastEqual: string[] = [];
  let open: Hunk | undefined;

  for (const part of parts) {
    if (!part.added && !part.removed) {
      if (open) open.after = part.value.slice(0, CONTEXT);
      open = undefined;
      lastEqual = part.value;
      line += part.value.length;
      continue;
    }
    if (!open) {
      open = {
        id: hunks.length,
        oldStart: line,
        oldLines: [],
        newLines: [],
        before: lastEqual.slice(-CONTEXT),
        after: [],
      };
      hunks.push(open);
    }
    if (part.removed) {
      open.oldLines.push(...part.value);
      line += part.value.length;
    } else {
      open.newLines.push(...part.value);
    }
  }
  return hunks;
}

/**
 * Finds where a hunk belongs in text that may have changed since the hunk was made.
 * Returns undefined when it is missing or ambiguous, so we never guess.
 */
export function locateHunk(text: string, hunk: Hunk, expected: number): number | undefined {
  const lines = normalizeEol(text).split("\n");
  const wanted = [...hunk.before, ...hunk.oldLines, ...hunk.after];
  const matches = (start: number) => {
    const from = start - hunk.before.length;
    return from >= 0 && from + wanted.length <= lines.length && wanted.every((l, i) => lines[from + i] === l);
  };
  if (matches(expected)) return expected;
  if (wanted.length === 0) return undefined;
  const found: number[] = [];
  for (let i = 0; i <= lines.length; i++) if (matches(i)) found.push(i);
  return found.length === 1 ? found[0] : undefined;
}

export function applyHunkAt(text: string, hunk: Hunk, start: number): string {
  const lines = normalizeEol(text).split("\n");
  lines.splice(start, hunk.oldLines.length, ...hunk.newLines);
  return lines.join("\n");
}

export interface TextEdit {
  old_text: string;
  new_text: string;
}

export class EditError extends Error {}

/** Applies exact-match replacements. Each old_text must occur exactly once. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  let result = normalizeEol(text);
  edits.forEach((edit, i) => {
    const oldText = normalizeEol(edit.old_text);
    const newText = normalizeEol(edit.new_text);
    if (oldText === "") {
      if (result !== "") throw new EditError(`Edit ${i + 1}: old_text is empty, but the file is not.`);
      result = newText;
      return;
    }
    const at = result.indexOf(oldText);
    if (at < 0) throw new EditError(`Edit ${i + 1}: old_text was not found in the file.`);
    if (result.indexOf(oldText, at + 1) >= 0) {
      throw new EditError(`Edit ${i + 1}: old_text occurs more than once. Include more surrounding text.`);
    }
    result = result.slice(0, at) + newText + result.slice(at + oldText.length);
  });
  return result;
}
