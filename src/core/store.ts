import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { z } from "zod";
import { Layout, Operation, type Item } from "./schema.ts";

/** The item changed since the caller last saw it. */
export class ConflictError extends Error {}

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(z.prettifyError(r.error));
  return r.data;
};

export const blankLayout = (): Layout => ({
  schemaVersion: 1, revision: 0, units: "in", name: "My unit",
  rooms: [], walls: [], openings: [], fixtures: [], furniture: [],
});

export async function load(file: string): Promise<Layout> {
  return parse(Layout, JSON.parse(await readFile(file, "utf8")));
}

const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 15_000;

async function withLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      await (await open(lock, "wx")).close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      // A crashed writer leaves its lock behind; real writes take milliseconds.
      const s = await stat(lock).catch(() => null);
      if (s && Date.now() - s.mtimeMs > LOCK_STALE_MS) await rm(lock, { force: true });
      else if (Date.now() > deadline) throw new Error("apartment file is locked by another process");
      else await new Promise((r) => setTimeout(r, 5 + Math.random() * 20));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { force: true });
  }
}

const turn = (deg: number) => ((deg % 360) + 360) % 360;

function nextId(l: Layout, type: string): string {
  const used = new Set([...l.rooms, ...l.walls, ...l.openings, ...l.fixtures, ...l.furniture].map((e) => e.id));
  let n = 1;
  while (used.has(`${type}-${n}`)) n++;
  return `${type}-${n}`;
}

/** Applies one operation to the layout in place and returns the affected item. */
export function apply(l: Layout, op: Operation): Item {
  if (op.op === "add") {
    const item: Item = {
      ...op.item,
      id: op.item.id ?? nextId(l, op.item.type),
      rotation: turn(op.item.rotation ?? 0),
      layer: op.item.layer ?? "standing",
    };
    l.furniture.push(item);
    return item;
  }
  const item = l.furniture.find((i) => i.id === op.id);
  if (!item) throw new ConflictError(`no furniture with id "${op.id}"`);
  for (const [k, v] of Object.entries(op.expected ?? {})) {
    if (item[k as keyof Item] !== v) throw new ConflictError(`${item.label} was changed by someone else (${k})`);
  }
  if (op.op === "remove") l.furniture.splice(l.furniture.indexOf(item), 1);
  else if (op.op === "update") Object.assign(item, op.changes);
  else {
    item.x = op.x ?? item.x;
    item.y = op.y ?? item.y;
    if (op.rotation !== undefined) item.rotation = turn(op.rotation);
  }
  return item;
}

/** The only way to change the file. Safe across processes. */
export async function commit(file: string, input: unknown): Promise<{ layout: Layout; item: Item }> {
  const op = parse(Operation, input);
  return withLock(file, async () => {
    const draft = await load(file);
    const item = apply(draft, op);
    draft.revision++;
    const layout = parse(Layout, draft);
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(layout, null, 2) + "\n");
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
    return { layout, item };
  });
}
