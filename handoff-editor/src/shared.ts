import type { Hunk } from "./core/diff";
import type { LineEdit } from "./core/patterns";

/** Types that the server and the browser both use. */

export type Mode = "manual" | "assist" | "auto";
export type Effort = "low" | "medium" | "high" | "xhigh";
export const MODELS = {
  "z-ai/glm-5.3:free": "GLM 5.3 (free)",
  "openrouter/free": "Any free model (OpenRouter picks)",
  "claude-opus-5-6": "Claude Opus 5.6 (paid, most capable)",
  "claude-sonnet-5-6": "Claude Sonnet 5.6 (paid, about half the price)",
  "code-builder": "Code Builder (small built-in model, no key needed)",
} as const;
export type Model = keyof typeof MODELS;
export const DEFAULT_MODEL: Model = "z-ai/glm-5.3:free";

/** What runs the models. Each company needs its own API key. An empty `keyHelp` means no key is needed. */
export const SERVICES = {
  openrouter: {
    name: "OpenRouter",
    keyHelp: "Create an API key at openrouter.ai/settings/keys and paste it here. You must be 18 or older to use OpenRouter. Its free models have a daily limit, and some may store what you send or train on it.",
  },
  claude: { name: "Claude", keyHelp: "Create an API key at platform.claude.com and paste it here. Requests are billed to that account." },
  builder: { name: "Code Builder", keyHelp: "" },
} as const;
export type Service = keyof typeof SERVICES;
export const serviceOf = (model: Model): Service => (model === "code-builder" ? "builder" : model.startsWith("claude-") ? "claude" : "openrouter");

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
