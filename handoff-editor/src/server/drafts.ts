import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import type { Drafts } from "../core/github";

/** Keeps uncommitted GitHub changes in the user's home folder, so stopping Handoff doesn't lose them. */
export function draftsOnDisk(folder = path.join(homedir(), ".handoff", "drafts")): Drafts {
  const place = (key: string) => path.join(folder, `${encodeURIComponent(key).replace(/\*/g, "%2A")}.json`);
  return {
    getItem(key) {
      try {
        return readFileSync(place(key), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    setItem(key, value) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileSync(place(key), value, { mode: 0o600 });
    },
    removeItem: (key) => rmSync(place(key), { force: true }),
  };
}
