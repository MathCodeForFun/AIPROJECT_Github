import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { build } from "esbuild";

const node = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outExtension: { ".js": ".mjs" },
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  logLevel: "warning",
};

const page = (entry) => ({ entryPoints: [entry], bundle: true, splitting: true, format: "esm", target: "es2022", minify: true, logLevel: "warning" });

/** On the website, the page does the local server's work itself. */
const inThePage = {
  name: "in-the-page",
  setup(b) {
    b.onResolve({ filter: /^\.\/(api|folder|github)$/ }, (args) => (path.basename(args.resolveDir) === "web" ? { path: path.resolve("src/site", `${args.path}.ts`) } : undefined));
  },
};

// Netlify reads this file. The page may only talk to the AI services, GitHub, and its own site to sign in.
// Rules from every matching path are added together, so /* must not hold any that the preview has to relax.
const pageRules = "default-src 'none'; script-src 'self'; connect-src 'self' https://api.anthropic.com https://openrouter.ai https://api.github.com; style-src 'self' 'unsafe-inline'; img-src data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// The preview runs the visitor's code, so it is cut off from the editor. src/server/app.ts has the local copy.
const previewRules = "sandbox allow-scripts allow-forms allow-modals; default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'";
const siteHeaders = [
  "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n",
  ...["/", "/index", "/index.html"].map((path) => `${path}\n  Content-Security-Policy: ${pageRules}\n`),
  ...["/run", "/run.html"].map((path) => `${path}\n  Content-Security-Policy: ${previewRules}\n`),
].join("");

if (process.argv.includes("--site")) {
  await rm("dist-site", { recursive: true, force: true });
  await build({ ...page("src/web/main.ts"), outdir: "dist-site", plugins: [inThePage] });
  const html = (await readFile("src/web/index.html", "utf8"))
    .replace(/\s*<meta name="handoff-token"[^>]*>/, "")
    .replace('<button id="settings"', `<button id="commit" hidden>Commit</button>
      <button id="repos" class="plain" title="Edit one of your GitHub repositories">Repositories</button>
      <button id="account" class="plain" hidden></button>
      $&`)
    .replace("Open another folder", "Open a folder, or add and download files")
    .replace("The AI edits files itself, and asks before running commands.", "The AI edits files itself. You can undo its changes.");
  await Promise.all([writeFile("dist-site/index.html", html), writeFile("dist-site/_headers", siteHeaders), ...["style.css", "run.html"].map((name) => copyFile(`src/web/${name}`, `dist-site/${name}`))]);
} else if (process.argv.includes("--tests")) {
  await rm("dist-test", { recursive: true, force: true });
  await build({ ...node, entryPoints: ["test/unit.test.ts", "test/server.test.ts", "test/site.test.ts", "test/openrouter.test.ts", "test/builder.test.ts", "test/auth.test.ts","test/github.test.ts"], outdir: "dist-test", sourcemap: true });
} else {
  await rm("dist", { recursive: true, force: true });
  await Promise.all([
    build({ ...node, entryPoints: { server: "src/server/main.ts" }, outdir: "dist" }),
    build({ ...page("src/web/main.ts"), outdir: "dist/web" }),
  ]);
  await Promise.all(["index.html", "style.css", "run.html"].map((name) => copyFile(`src/web/${name}`, `dist/web/${name}`)));
}
