import { z } from "zod";
import { Layout, Operation, type Item, type Piece } from "./schema.ts";
import { same } from "./shape.ts";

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

type FurnitureOp = Extract<Operation, { op: "add" | "move" | "update" | "remove" }>;

/** Applies one furniture operation to `l` in place and returns the affected item. */
function changeFurniture(l: Layout, op: FurnitureOp): Item {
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
    if (!same(item[k as keyof Item] ?? null, v ?? null)) throw new ConflictError(`${item.label} was changed by someone else (${k})`);
  }
  if (op.op === "remove") l.furniture.splice(l.furniture.indexOf(item), 1);
  else if (op.op === "update") {
    Object.assign(item, op.changes);
    for (const [k, v] of Object.entries(op.changes)) if (v === null) delete item[k as keyof Item];
  }
  else {
    item.x = op.x ?? item.x;
    item.y = op.y ?? item.y;
    if (op.rotation !== undefined) item.rotation = turn(op.rotation);
  }
  return item;
}

const must = <T extends { id: string }>(list: T[], id: string): T => {
  const found = list.find((e) => e.id === id);
  if (!found) throw new ConflictError(`"${id}" was already removed`);
  return found;
};

/** Applies one operation in place. Returns the id it touched, and the item for furniture. */
function change(l: Layout, op: Operation): { id?: string; item?: Item } {
  switch (op.op) {
    case "save-piece": {
      const library = (l.library ??= []);
      const known = library.find((p) => same({ ...p, id: "" }, { ...op.piece, id: "" }));
      if (known) return { id: known.id };
      const used = new Set(library.map((p) => p.id));
      let n = 1;
      while (used.has(`${op.piece.type}-${n}`)) n++;
      const id = op.piece.id ?? `${op.piece.type}-${n}`;
      library.push({ ...op.piece, id });
      return { id };
    }
    case "remove-piece":
      must(l.library ?? [], op.id);
      l.library = l.library!.filter((p) => p.id !== op.id);
      return { id: op.id };
    case "add-wall": {
      const id = op.wall.id ?? nextId(l, "wall");
      l.walls.push({ ...op.wall, id });
      return { id };
    }
    case "update-wall":
      Object.assign(must(l.walls, op.id), op.changes);
      return { id: op.id };
    case "remove-wall":
      l.walls.splice(l.walls.indexOf(must(l.walls, op.id)), 1);
      l.openings = l.openings.filter((o) => o.wallId !== op.id);
      return { id: op.id };
    case "add-opening": {
      const id = op.opening.id ?? nextId(l, op.opening.type);
      l.openings.push({ ...op.opening, id });
      return { id };
    }
    case "update-opening":
      Object.assign(must(l.openings, op.id), op.changes);
      return { id: op.id };
    case "remove-opening":
      l.openings.splice(l.openings.indexOf(must(l.openings, op.id)), 1);
      return { id: op.id };
    case "set-fixtures":
      l.fixtures = op.fixtures;
      return {};
    case "set-look":
      if (op.look) l.look = op.look;
      else delete l.look;
      return {};
    case "set-plan":
      l.walls = op.walls;
      l.openings = op.openings;
    // falls through
    case "set-background":
      if (op.background) l.background = op.background;
      else delete l.background;
      return {};
    default: {
      const item = changeFurniture(l, op);
      return { id: item.id, item };
    }
  }
}

/** Restoring an older layout must not lose pieces saved since. */
export function mergeLibrary(current: Piece[] = [], restored: Piece[] = []): Piece[] {
  const known = new Set(current.map((p) => p.id));
  return [...current, ...restored.filter((p) => !known.has(p.id))].slice(0, 500);
}

/** Validates an operation and returns the new layout. The one given is left alone. */
export function apply(current: Layout, input: unknown): { layout: Layout; id?: string; item?: Item } {
  const op = parse(Operation, input);
  const draft = structuredClone(current);
  const touched = change(draft, op);
  draft.revision++;
  return { layout: parse(Layout, draft), ...touched };
}
