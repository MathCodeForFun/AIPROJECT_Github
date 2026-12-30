import { statSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { EditorServer } from "./app";

const root = path.resolve(process.argv[2] ?? process.cwd());
if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(`${root} isn't a folder.`);
  process.exit(1);
}
const port = Number(process.env.PORT ?? 4317);
const server = new EditorServer(root, path.join(path.dirname(fileURLToPath(import.meta.url)), "web"));

server.http.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Handoff may already be running. To use another, set PORT.` : error.message);
  process.exit(1);
});
server.http.listen(port, "127.0.0.1", () => {
  console.log(`Handoff is running. Open http://127.0.0.1:${port} in your browser.\nFolder: ${root}\nPress Ctrl+C to stop.`);
});
