import { axis } from "./geometry.ts";
import { presetFor } from "./product.ts";
import { PRESETS } from "./presets.ts";
import type { Item, Layout, Look, Material, Opening, Wall } from "./schema.ts";

/** Used until someone picks finishes. The heights are common ones, not measurements. */
export const DEFAULT_LOOK: Look = { ceiling: 108, wall: "#f0ece4", trim: "#ffffff", floor: { kind: "wood", color: "#b88c5e" }, areas: [] };

/** How a piece is drawn in 3D, worked out from its type or else its name. */
export type Model = "sofa" | "armchair" | "coffee-table" | "tv-stand" | "bed" | "nightstand" | "dresser" | "desk" | "dining-table" | "chair" | "bookshelf" | "rug" | "block" | Fixture;

/** Things that belong to the apartment: typical height, material and color. */
const FIXTURES = {
  "base-cabinet": [36, "wood", "#55514e"], "sink-cabinet": [36, "wood", "#55514e"], "upper-cabinet": [36, "wood", "#55514e"],
  island: [36, "wood", "#55514e"], backsplash: [18, "stone", "#d9d6cf"], range: [47, "metal", "#b4b6b8"], microwave: [16, "metal", "#b4b6b8"],
  dishwasher: [36, "metal", "#b4b6b8"], fridge: [67, "metal", "#b4b6b8"], vanity: [34, "wood", "#55514e"], toilet: [29, "painted", "#f6f6f4"],
  tub: [21, "painted", "#f6f6f4"], shower: [80, "glass", "#f0f0ee"], "washer-dryer": [76, "painted", "#eeeeec"], "water-heater": [60, "painted", "#d5d5d2"],
  "air-handler": [66, "metal", "#b9bbbd"], "folding-door": [108, "painted", "#f7f6f3"], "closet-shelf": [14, "painted", "#f7f6f3"],
  pendant: [36, "metal", "#1f1f20"], fan: [16, "metal", "#2b2b2d"], deck: [1, "wood", "#9a8f82"], railing: [42, "metal", "#2b2b2d"],
} satisfies Record<string, [number, Material, string]>;
export type Fixture = keyof typeof FIXTURES;
export const isFixture = (type: string): type is Fixture => Object.hasOwn(FIXTURES, type);

export function modelOf(i: Pick<Item, "type" | "label" | "layer">): Model {
  if (isFixture(i.type)) return i.type;
  if (i.layer === "floor") return "rug";
  const type = PRESETS.find((p) => p.type === i.type)?.type ?? presetFor(i.label)?.type;
  return type && type !== "rug" ? (type as Model) : "block";
}

/** Typical height in inches, main material and a natural color for each model. */
const TYPICAL: Record<Model, [number, Material, string]> = {
  ...FIXTURES,
  sofa: [34, "fabric", "#a9a196"], armchair: [35, "fabric", "#8f9a8c"], "coffee-table": [18, "wood", "#9b6b43"],
  "tv-stand": [22, "wood", "#7d5638"], bed: [46, "fabric", "#cfc7ba"], nightstand: [25, "wood", "#a67850"],
  dresser: [34, "wood", "#a67850"], desk: [30, "wood", "#b58a5c"], "dining-table": [30, "wood", "#94683f"],
  chair: [34, "wood", "#94683f"], bookshelf: [72, "wood", "#8a6242"], rug: [0.5, "fabric", "#c9b9a4"], block: [30, "painted", "#b9bcc0"],
};

const typical = (i: Pick<Item, "type" | "label" | "layer">): [number, Material, string] => TYPICAL[modelOf(i)];
export const heightOf = (i: Pick<Item, "type" | "label" | "layer" | "height">): number => i.height ?? typical(i)[0];
export const materialOf = (i: Pick<Item, "type" | "label" | "layer" | "material">): Material => i.material ?? typical(i)[1];
/** A color someone picked, or a natural one. The bright 2D defaults only tell types apart. */
export const colorIn3D = (i: Pick<Item, "type" | "label" | "layer" | "color">): string => i.color ?? typical(i)[2];

/** The bottom and top of an opening, kept under the ceiling. */
export function openingHeights(o: Opening, ceiling: number): { bottom: number; top: number } {
  const bottom = Math.min(o.type === "window" ? (o.sill ?? 30) : 0, ceiling - 1);
  // An open gap runs to the ceiling unless a height is set.
  const height = o.height ?? (o.type === "window" ? 54 : o.type === "door" ? 80 : ceiling);
  return { bottom, top: Math.min(ceiling, bottom + height) };
}

export type Block = { start: number; end: number; bottom: number; top: number };

/** Splits a wall into solid blocks around its doors, gaps and windows. */
export function wallBlocks(l: Pick<Layout, "openings">, w: Wall, ceiling: number): Block[] {
  const { length } = axis(w);
  const holes = l.openings.filter((o) => o.wallId === w.id).sort((a, b) => a.offset - b.offset);
  const out: Block[] = [];
  let from = 0;
  for (const o of holes) {
    const start = Math.max(from, o.offset);
    const end = Math.min(length, o.offset + o.width);
    if (end <= start) continue;
    if (start > from) out.push({ start: from, end: start, bottom: 0, top: ceiling });
    const { bottom, top } = openingHeights(o, ceiling);
    if (bottom > 0) out.push({ start, end, bottom: 0, top: bottom });
    if (top < ceiling) out.push({ start, end, bottom: top, top: ceiling });
    from = end;
  }
  if (length > from) out.push({ start: from, end: length, bottom: 0, top: ceiling });
  return out;
}
