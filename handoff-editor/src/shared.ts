import type { Hunk } from "./core/diff";
import type { LineEdit } from "./core/patterns";

/** Types that the server and the browser both use. */

export type Mode = "manual" | "assist" | "auto";
export type Effort = "low" | "medium" | "high" | "xhigh";
export const MODELS = { "claude-opus-5-6": "Opus 5.6 (most capable)", "claude-sonnet-5-6": "Sonnet 5.6 (about half the price)" } as const;
export type Model = keyof typeof MODELS;

/** Opened by itself when a project has one at its top level. */
export const DEFAULT_FILE = "index.html";

export interface AppState {
  root: string;
  mode: Mode;
  model: Model;
  effort: Effort;
}

export type HunkState = "pending" | "accepted" | "rejected" | "stale";

export interface Proposal {
  id: number;
  path: string;
  isNew: boolean;
  summary: string;
  hunks: Hunk[];
  states: HunkState[];
}

export interface Selection {
  path: string;
  /** 1-based. Zero when nothing is selected. */
  from: number;
  to: number;
  text: string;
}

export interface FinishRequest {
  path: string;
  examples: LineEdit[];
  /** 0-based lines, with the text they had when the offer was made. */
  lines: { line: number; text: string }[];
}

export type Approval = "once" | "all" | "no";

export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "restart" }
  | { type: "tool"; id: string; label: string }
  | { type: "tool_done"; id: string; ok: boolean; detail: string }
  | { type: "approval"; id: string; command: string }
  | { type: "file"; path: string }
  | { type: "proposal"; proposal: Proposal }
  | { type: "done"; changed: string[] }
  | { type: "error"; message: string; needsKey: boolean; changed: string[] };

export type OneOffResult = { proposal: Proposal } | { applied: string } | { nothing: string };
