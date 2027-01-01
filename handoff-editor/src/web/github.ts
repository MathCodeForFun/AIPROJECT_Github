import type { AppState } from "../shared";
import type { FolderHost } from "./folder";

/** Signing in and editing GitHub repositories exist only on the website, where src/site/github.ts takes the place of this file. */

export interface GitHubHost extends FolderHost {
  /** Shows a new state without closing the open files. */
  update(state: AppState): Promise<void>;
  say(...content: (Node | string)[]): void;
  /** Runs something and shows the problem if it fails. */
  guard(work: () => Promise<unknown>): Promise<void>;
}

export const savedLabel = () => "Saved";
export const renderGitHub = () => {};
export const startGitHub = (_host: GitHubHost) => {};
