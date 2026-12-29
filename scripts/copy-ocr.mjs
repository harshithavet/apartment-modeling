// The text reader loads these at run time, from this site rather than a public CDN.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";

const from = (p) => new URL(`../node_modules/${p}`, import.meta.url);
const to = (p) => new URL(`../dist/ocr/${p}`, import.meta.url);
mkdirSync(to(""), { recursive: true });
copyFileSync(from("tesseract.js/dist/worker.min.js"), to("worker.min.js"));
copyFileSync(from("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), to("eng.traineddata.gz"));
for (const f of readdirSync(from("tesseract.js-core/"))) if (/lstm\.wasm\.js$/.test(f)) copyFileSync(from(`tesseract.js-core/${f}`), to(f));
