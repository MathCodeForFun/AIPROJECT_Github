// Trains the Code Builder's model on src/core/builder/examples.ts. Takes a few seconds, and needs no special hardware.
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const saved = "src/core/builder/model.json";
const program = "node_modules/.cache/train.mjs";
if (!existsSync(saved)) await writeFile(saved, '{"labels":[],"vocabulary":[],"scale":1,"weights":""}\n');
await build({ entryPoints: ["src/core/builder/train.ts"], bundle: true, platform: "node", format: "esm", outfile: program, logLevel: "warning" });
const { train } = await import(pathToFileURL(program).href);

const started = Date.now();
const { samples, ...model } = train();
await writeFile(saved, `${JSON.stringify(model)}\n`);
console.log(`Trained on ${samples} example requests in ${((Date.now() - started) / 1000).toFixed(1)} s. It knows ${model.labels.length} things and ${model.vocabulary.length} words and word pairs.`);
