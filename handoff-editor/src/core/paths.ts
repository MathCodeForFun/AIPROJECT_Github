import { realpath } from "node:fs/promises";
import * as path from "node:path";
import { isSecretFile, PathError } from "./secrets";

export { isSecretFile, PathError };

const isInside = (root: string, target: string) => {
  const rel = path.relative(root, target);
  return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
};

/** Resolves a path, and refuses anything outside the project. Only the user may open secret files. */
export async function resolveInProject(root: string, requested: string, allowSecrets = false): Promise<string> {
  const target = path.resolve(root, requested);
  if (!isInside(root, target)) throw new PathError(`${requested} is outside the project folder.`);

  // Follow links on the part that exists, so a link can't lead out of the project.
  const realRoot = await realpath(root);
  let existing = target;
  for (;;) {
    try {
      const real = await realpath(existing);
      if (!isInside(realRoot, real)) throw new PathError(`${requested} links to a place outside the project folder.`);
      if (!allowSecrets && isSecretFile(real)) throw new PathError(`${requested} may hold secrets, so the AI can't open it.`);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      existing = path.dirname(existing);
    }
  }
  if (path.relative(root, target).split(path.sep).some((p) => p.toLowerCase() === ".git")) {
    throw new PathError("Files inside .git can't be opened here.");
  }
  if (!allowSecrets && isSecretFile(target)) throw new PathError(`${requested} may hold secrets, so the AI can't open it.`);
  return target;
}
