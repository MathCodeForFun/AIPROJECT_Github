import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer, IncomingMessage, Server, ServerResponse } from "node:http";
import * as path from "node:path";
import { UserError } from "../core/files";
import type { ChatEvent } from "../shared";
import { COMMAND_TIMEOUT_MS, runCommand } from "./command";
import { draftsOnDisk } from "./drafts";
import { Project } from "./project";
import { describe, isRoute, Place, Session } from "./session";

const MAX_BODY = 8_000_000;
const PAGE_RULES = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** The preview runs the user's code, so it is cut off from the editor. esbuild.mjs has the website's copy. */
const PREVIEW_RULES = "sandbox allow-scripts allow-forms allow-modals; default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'";
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

const place = (root: string): Place => ({
  root,
  files: new Project(root),
  commands: {
    shell: process.platform === "win32" ? "cmd.exe on Windows" : `/bin/sh on ${process.platform}`,
    timeoutSeconds: COMMAND_TIMEOUT_MS / 1000,
    run: (command, signal) => runCommand(command, root, signal),
  },
});

/** The local server. It can edit files and run commands, so it only answers its own page on this computer. */
export class EditorServer {
  readonly token = randomBytes(32).toString("hex");
  readonly http: Server;
  private readonly session: Session;

  constructor(root: string, private readonly webDir: string) {
    this.session = new Session(place(root), false, draftsOnDisk());
    this.http = createServer((req, res) => {
      this.handle(req, res).catch((error) => this.fail(res, error));
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    // Other websites can point their own name at 127.0.0.1, so check the name that was used.
    const port = req.socket.localPort;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const { host = "", origin } = req.headers;
    if (!hosts.includes(host) || (origin && origin !== `http://${host}`)) throw new UserError("Not allowed.", 403);

    const { pathname } = new URL(req.url ?? "/", `http://${host}`);
    if (req.method === "GET") return this.serveFile(pathname, res);
    const route = /^\/api\/(\w+)$/.exec(pathname)?.[1] ?? "";
    if (req.method !== "POST" || !(route === "folder" || isRoute(route))) throw new UserError("Not found.", 404);
    const given = Buffer.from(String(req.headers["x-handoff-token"] ?? ""));
    const expected = Buffer.from(this.token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UserError("Handoff was restarted. Reload this page.", 403);
    }
    const body = await readJson(req);

    const emit = (event: ChatEvent) => {
      if (!res.headersSent) res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
      if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(event) + "\n");
    };
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const result = route === "folder" ? await this.openFolder(body) : await this.session.run(route, body, emit, gone.signal);
    if (route === "chat") return void res.end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result ?? {}));
  }

  private async openFolder(body: unknown) {
    const given = String((body as { path?: unknown } | null)?.path ?? "").trim().replace(/^"(.*)"$/, "$1");
    if (!path.isAbsolute(given)) throw new UserError("Give the full path, such as C:\\code\\my-project.");
    const root = path.resolve(given);
    if (!(await stat(root).catch(() => undefined))?.isDirectory()) throw new UserError("That folder doesn't exist.");
    return this.session.open(place(root));
  }

  private async serveFile(pathname: string, res: ServerResponse) {
    const name = pathname === "/" ? "/index.html" : pathname;
    const type = TYPES[path.extname(name)];
    if (!type || !/^\/[\w.-]+$/.test(name)) throw new UserError("Not found.", 404);
    let body = await readFile(path.join(this.webDir, name), "utf8").catch(() => {
      throw new UserError("Not found.", 404);
    });
    if (name === "/index.html") body = body.replace("__TOKEN__", this.token);
    res.writeHead(200, {
      "content-type": type,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy": name === "/run.html" ? PREVIEW_RULES : PAGE_RULES,
    });
    res.end(body);
  }

  private fail(res: ServerResponse, error: unknown) {
    const { status, message, needsKey } = describe(error);
    if (status === 500) console.error(error);
    if (res.headersSent) return void res.end();
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: message, needsKey }));
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new UserError("That's too much text to send at once.", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new UserError("The request wasn't valid.");
  }
}
