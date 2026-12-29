import type { Item } from "./schema.ts";

export type Preset = Pick<Item, "type" | "label" | "width" | "depth" | "layer"> & { color: string };

/** Starting sizes only; every item can be resized after it is added. */
export const PRESETS: Preset[] = [
  { type: "sofa", label: "Sofa", width: 84, depth: 36, layer: "standing", color: "#1f9e8f" },
  { type: "armchair", label: "Armchair", width: 34, depth: 34, layer: "standing", color: "#58b368" },
  { type: "coffee-table", label: "Coffee table", width: 48, depth: 24, layer: "standing", color: "#f0a830" },
  { type: "tv-stand", label: "TV stand", width: 60, depth: 16, layer: "standing", color: "#34608c" },
  { type: "bed", label: "Queen bed", width: 60, depth: 80, layer: "standing", color: "#5a6fe0" },
  { type: "nightstand", label: "Nightstand", width: 20, depth: 16, layer: "standing", color: "#9aa8f2" },
  { type: "dresser", label: "Dresser", width: 60, depth: 18, layer: "standing", color: "#c4527e" },
  { type: "desk", label: "Desk", width: 55, depth: 28, layer: "standing", color: "#8d5bd1" },
  { type: "dining-table", label: "Dining table", width: 60, depth: 36, layer: "standing", color: "#d9713c" },
  { type: "chair", label: "Chair", width: 18, depth: 20, layer: "standing", color: "#f2875f" },
  { type: "bookshelf", label: "Bookshelf", width: 32, depth: 12, layer: "standing", color: "#9c5f35" },
  { type: "rug", label: "Rug", width: 96, depth: 60, layer: "floor", color: "#f5c3d2" },
];

export const colorOf = (item: Pick<Item, "type" | "color">): string =>
  item.color ?? PRESETS.find((p) => p.type === item.type)?.color ?? "#6b8794";
