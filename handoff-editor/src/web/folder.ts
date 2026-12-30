import type { AppState } from "../shared";
import { api } from "./api";
import { ask, el } from "./dom";

export interface FolderHost {
  state: AppState;
  /** Saves everything before the project changes. */
  save(): Promise<void>;
  opened(state: AppState): Promise<void>;
  /** The file on screen, if any. */
  current(): { path: string; text: string } | undefined;
  filesAdded(): Promise<void>;
}

export async function openFolder(host: FolderHost) {
  await ask(
    "Open a folder",
    [el("label", {}, "Full path", el("input", { name: "path", required: true, value: host.state.github.repo ? "" : host.state.root, spellcheck: "false" })), el("p", {}, "This closes your open files and starts a new chat.")],
    "Open",
    async (form) => {
      await host.save();
      await host.opened(await api<AppState>("folder", { path: form.get("path") }));
    },
  );
}
