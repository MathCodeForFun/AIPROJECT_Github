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
    b.onResolve({ filter: /^\.\/(api|folder)$/ }, (args) => (path.basename(args.resolveDir) === "web" ? { path: path.resolve("src/site", `${args.path}.ts`) } : undefined));
  },
};

// Netlify reads this file. The page may only talk to the AI services.
const siteHeaders = `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; connect-src https://api.anthropic.com https://openrouter.ai; style-src 'self' 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
`;

if (process.argv.includes("--site")) {
  await rm("dist-site", { recursive: true, force: true });
  await build({ ...page("src/web/main.ts"), outdir: "dist-site", plugins: [inThePage] });
  const html = (await readFile("src/web/index.html", "utf8"))
    .replace(/\s*<meta name="handoff-token"[^>]*>/, "")
    .replace("Open another folder", "Open a folder, or add and download files")
    .replace("The AI edits files itself, and asks before running commands.", "The AI edits files itself. You can undo its changes.");
  await Promise.all([writeFile("dist-site/index.html", html), writeFile("dist-site/_headers", siteHeaders), copyFile("src/web/style.css", "dist-site/style.css")]);
} else if (process.argv.includes("--tests")) {
  await rm("dist-test", { recursive: true, force: true });
  await build({ ...node, entryPoints: ["test/unit.test.ts", "test/server.test.ts", "test/site.test.ts", "test/openrouter.test.ts"], outdir: "dist-test", sourcemap: true });
} else {
  await rm("dist", { recursive: true, force: true });
  await Promise.all([
    build({ ...node, entryPoints: { server: "src/server/main.ts" }, outdir: "dist" }),
    build({ ...page("src/web/main.ts"), outdir: "dist/web" }),
  ]);
  await Promise.all(["index.html", "style.css"].map((name) => copyFile(`src/web/${name}`, `dist/web/${name}`)));
}
