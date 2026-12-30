import { z } from "zod";
import { Style } from "./style.ts";
import { shapeProblem } from "./shape.ts";

// All lengths are inches. Origin is top-left, x goes right, y goes down.
const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and hyphens");
const coord = z.number().min(-100_000).max(100_000);
const size = z.number().positive().max(10_000);
const point = z.tuple([coord, coord]);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use #rrggbb");

export const Room = z.strictObject({ id, name: z.string(), points: z.array(point).min(3) });

/** Centerline plus thickness. */
export const Wall = z.strictObject({ id, from: point, to: point, thickness: size });

export const Opening = z.strictObject({
  id,
  type: z.enum(["door", "window", "opening"]),
  wallId: z.string(),
  /** From the wall's `from` point to the near edge of the opening. */
  offset: z.number().min(0),
  width: size,
  hinge: z.enum(["start", "end"]).optional(),
  /** Side the door opens to, looking from the wall's `from` to its `to`. */
  swing: z.enum(["left", "right"]).optional(),
  /** From the floor to the bottom of a window. */
  sill: z.number().min(0).max(200).optional(),
  height: z.number().min(1).max(240).optional(),
  /** How a door opens. A plain hinged door if left out. */
  style: z.enum(["swing", "sliding", "folding", "barn"]).optional(),
});

export const Material = z.enum(["fabric", "leather", "wood", "metal", "glass", "stone", "painted"]);
export const Floor = z.strictObject({ kind: z.enum(["wood", "tile", "carpet", "concrete"]), color });

/** Finishes for the 3D view. `areas` have a different floor, such as bathroom tile. */
export const Look = z.strictObject({
  ceiling: z.number().min(72).max(240),
  wall: color,
  trim: color,
  /** Handles, hinges and rails. */
  metal: color.optional(),
  /** Roller shades on the windows. No shades if left out. */
  shade: color.optional(),
  floor: Floor,
  areas: z.array(z.strictObject({ x: coord, y: coord, width: size, height: size, floor: Floor })).max(50),
});

const pictureId = z.string().regex(/^\d{13}-[0-9a-f]{8}$/);

/** A saved picture of the real product: all of a rug, or a sample of a fabric that repeats every `inches`. */
export const Design = z.strictObject({ imageId: pictureId, use: z.enum(["whole", "swatch"]), inches: size.optional() });

/** `length` runs from the back edge to the front, and is the full depth if left out. */
const Arm = z.strictObject({ width: size, length: size.optional() });

/** Width and depth stay the overall size. Left and right are as seen facing the front. */
export const Shape = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("rect") }),
  /** One side part makes an L, two make a U. `back` is how deep the main part is. */
  z.strictObject({ kind: z.literal("sectional"), back: size, left: Arm.optional(), right: Arm.optional() }),
  /** Fits into a corner, with a diagonal front. `side` is how deep the straight ends are. */
  z.strictObject({ kind: z.literal("corner"), side: z.number().min(0).max(10_000) }),
  z.strictObject({ kind: z.literal("round") }),
  /** A straight front with a rounded back, like a barrel chair. */
  z.strictObject({ kind: z.literal("barrel") }),
]);

/** A stored 3D model file. `turn` is how far to rotate it so its front faces the right way. */
export const Model = z.strictObject({ id: pictureId, turn: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional() });

export const Item = z.strictObject({
  id,
  type: id,
  label: z.string().trim().min(1).max(80),
  width: size,
  depth: size,
  /** Center of the item. */
  x: coord,
  y: coord,
  /** Degrees clockwise. */
  rotation: z.number().min(0).lt(360),
  /** "floor" is for rugs, which other items may sit on. */
  layer: z.enum(["standing", "floor"]),
  color: color.optional(),
  /** The product page the item came from. */
  url: z.string().max(4000).regex(/^https:\/\//, "use an https link").optional(),
  shape: Shape.optional(),
  height: z.number().min(0.1).max(120).optional(),
  /** From the floor to the underside, for things on a wall or ceiling. */
  lift: z.number().min(0).max(240).optional(),
  material: Material.optional(),
  /** Legs, frame or trim. */
  accent: color.optional(),
  design: Design.optional(),
  /** How the real product is built. Without one, a typical piece of its type is drawn. */
  style: Style.optional(),
  /** The real product's own 3D model, shown in place of a built one. */
  model: Model.optional(),
});

/** A piece kept for adding again later. */
export const Piece = Item.omit({ x: true, y: true, rotation: true });

/** An uploaded picture of the floor plan, scaled so it can be traced. */
export const Background = z.strictObject({
  imageId: pictureId,
  /** Top-left corner. */
  x: coord,
  y: coord,
  width: size,
  height: size,
  opacity: z.number().min(0.05).max(1),
});

export const Layout = z
  .strictObject({
    schemaVersion: z.literal(1),
    revision: z.number().int().min(0),
    units: z.literal("in"),
    name: z.string(),
    background: Background.optional(),
    rooms: z.array(Room),
    walls: z.array(Wall),
    openings: z.array(Opening),
    fixtures: z.array(Item),
    furniture: z.array(Item),
    look: Look.optional(),
    library: z.array(Piece).max(500, "My furniture is full; remove something first").optional(),
  })
  .superRefine((l, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const seen = new Set<string>();
    for (const e of [...l.rooms, ...l.walls, ...l.openings, ...l.fixtures, ...l.furniture]) {
      if (seen.has(e.id)) fail(`duplicate id "${e.id}"`);
      seen.add(e.id);
    }
    for (const i of [...l.fixtures, ...l.furniture, ...(l.library ?? [])]) {
      const problem = shapeProblem(i);
      if (problem) fail(`${i.label} ${problem}`);
    }
    if (new Set(l.library?.map((p) => p.id)).size !== (l.library?.length ?? 0)) fail("duplicate saved piece");
    for (const w of l.walls) {
      if (w.from[0] === w.to[0] && w.from[1] === w.to[1]) fail(`wall "${w.id}" has no length`);
    }
    for (const o of l.openings) {
      const w = l.walls.find((w) => w.id === o.wallId);
      if (!w) {
        fail(`opening "${o.id}" refers to missing wall "${o.wallId}"`);
        continue;
      }
      const length = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
      if (o.offset + o.width > length + 0.01) fail(`opening "${o.id}" does not fit on wall "${w.id}"`);
      if (o.type === "door" && (!o.hinge || !o.swing)) fail(`door "${o.id}" needs hinge and swing`);
    }
  });

/** Null clears a field that a piece can do without. */
const changes = Item.omit({ id: true }).partial().extend({ accent: color.nullable().optional(), design: Design.nullable().optional(), style: Style.nullable().optional(), model: Model.nullable().optional() });

export const Operation = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add"),
    item: Item.partial({ id: true, rotation: true, layer: true }),
  }),
  z.strictObject({
    op: z.literal("move"),
    id: z.string(),
    x: coord.optional(),
    y: coord.optional(),
    rotation: z.number().optional(),
    expected: changes.optional(),
  }),
  z.strictObject({ op: z.literal("update"), id: z.string(), changes, expected: changes.optional() }),
  z.strictObject({ op: z.literal("remove"), id: z.string(), expected: changes.optional() }),
  /** Saving an identical piece again changes nothing. */
  z.strictObject({ op: z.literal("save-piece"), piece: Piece.partial({ id: true }) }),
  z.strictObject({ op: z.literal("remove-piece"), id: z.string() }),
  z.strictObject({ op: z.literal("add-wall"), wall: Wall.partial({ id: true }) }),
  z.strictObject({ op: z.literal("update-wall"), id: z.string(), changes: Wall.omit({ id: true }).partial() }),
  /** Also removes the doors and windows on the wall. */
  z.strictObject({ op: z.literal("remove-wall"), id: z.string() }),
  z.strictObject({ op: z.literal("add-opening"), opening: Opening.partial({ id: true }) }),
  z.strictObject({ op: z.literal("update-opening"), id: z.string(), changes: Opening.omit({ id: true }).partial() }),
  z.strictObject({ op: z.literal("remove-opening"), id: z.string() }),
  /** Swaps the picture and everything drawn on it in one step. */
  z.strictObject({ op: z.literal("set-plan"), background: Background.nullable(), walls: z.array(Wall).max(1000), openings: z.array(Opening).max(1000) }),
  z.strictObject({ op: z.literal("set-fixtures"), fixtures: z.array(Item).max(500) }),
  z.strictObject({ op: z.literal("set-look"), look: Look.nullable() }),
  z.strictObject({ op: z.literal("set-background"), background: Background.nullable() }),
]);

export type Layout = z.infer<typeof Layout>;
export type Item = z.infer<typeof Item>;
export type Piece = z.infer<typeof Piece>;
export type Material = z.infer<typeof Material>;
export type Design = z.infer<typeof Design>;
export type Model = z.infer<typeof Model>;
export type Look = z.infer<typeof Look>;
export type Shape = z.infer<typeof Shape>;
export type Wall = z.infer<typeof Wall>;
export type Background = z.infer<typeof Background>;
export type Opening = z.infer<typeof Opening>;
export type Operation = z.infer<typeof Operation>;
