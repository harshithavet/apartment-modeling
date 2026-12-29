import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Layout } from "../core/schema.ts";

const KEEP = 30;

/** Keeps the last version of each day (UTC) on which something changed. */
export async function backup(dir: string, layout: Layout) {
  await mkdir(dir, { recursive: true });
  const file = join(dir, `apartment-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(`${file}.tmp`, JSON.stringify(layout, null, 2) + "\n");
  await rename(`${file}.tmp`, file);
  const all = (await readdir(dir)).filter((f) => /^apartment-\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
  for (const old of all.slice(0, -KEEP)) await rm(join(dir, old));
}
