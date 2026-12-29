import { z } from "zod";
import { Layout, Operation, type Item } from "./schema.ts";

/** The item changed since the caller last saw it. */
export class ConflictError extends Error {}

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(z.prettifyError(r.error));
  return r.data;
}

export const blankLayout = (): Layout => ({
  schemaVersion: 1, revision: 0, units: "in", name: "My unit",
  rooms: [], walls: [], openings: [], fixtures: [], furniture: [],
});

const turn = (deg: number) => ((deg % 360) + 360) % 360;

function nextId(l: Layout, type: string): string {
  const used = new Set([...l.rooms, ...l.walls, ...l.openings, ...l.fixtures, ...l.furniture].map((e) => e.id));
  let n = 1;
  while (used.has(`${type}-${n}`)) n++;
  return `${type}-${n}`;
}

/** Applies one operation to `l` in place and returns the affected item. */
function change(l: Layout, op: Operation): Item {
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

/** Validates an operation and returns the new layout. The one given is left alone. */
export function apply(current: Layout, input: unknown): { layout: Layout; item: Item } {
  const op = parse(Operation, input);
  const draft = structuredClone(current);
  const item = change(draft, op);
  draft.revision++;
  return { layout: parse(Layout, draft), item };
}
