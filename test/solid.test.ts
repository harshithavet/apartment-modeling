import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { apply, blankLayout } from "../src/core/operations.ts";
import { PRESETS } from "../src/core/presets.ts";
import { Layout, Operation, type Shape } from "../src/core/schema.ts";
import { DEFAULT_LOOK, heightOf, modelOf, openingHeights, wallBlocks } from "../src/core/solid.ts";
import { footprint } from "../src/core/spaces.ts";
import { buildFurniture } from "../src/web/three/furniture.ts";
import { buildStructure } from "../src/web/three/structure.ts";

const paint = () => new THREE.MeshBasicMaterial();
const wall = (id: string, from: [number, number], to: [number, number]) => ({ id, from, to, thickness: 6 });

function room() {
  const l = blankLayout();
  l.walls = [wall("n", [0, 0], [200, 0]), wall("e", [200, 0], [200, 120]), wall("s", [200, 120], [0, 120]), wall("w", [0, 120], [0, 0]), wall("mid", [100, 0], [100, 120])];
  l.openings = [
    { id: "door", type: "door", wallId: "mid", offset: 40, width: 32, hinge: "start", swing: "left" },
    { id: "win", type: "window", wallId: "n", offset: 20, width: 40, sill: 32, height: 50 },
  ];
  return Layout.parse(l);
}

describe("walls in 3D", () => {
  it("leaves holes exactly where the doors and windows are", () => {
    const l = room();
    expect(wallBlocks(l, l.walls[4], 108)).toEqual([
      { start: 0, end: 40, bottom: 0, top: 108 }, { start: 40, end: 72, bottom: 80, top: 108 }, { start: 72, end: 120, bottom: 0, top: 108 },
    ]);
    expect(wallBlocks(l, l.walls[0], 108)).toEqual([
      { start: 0, end: 20, bottom: 0, top: 108 }, { start: 20, end: 60, bottom: 0, top: 32 },
      { start: 20, end: 60, bottom: 82, top: 108 }, { start: 60, end: 200, bottom: 0, top: 108 },
    ]);
  });

  it("solid wall and holes add up to the whole wall", () => {
    const l = room();
    for (const w of l.walls) {
      const length = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
      const solid = wallBlocks(l, w, 96).reduce((n, b) => n + (b.end - b.start) * (b.top - b.bottom), 0);
      const holes = l.openings.filter((o) => o.wallId === w.id).reduce((n, o) => {
        const { bottom, top } = openingHeights(o, 96);
        return n + o.width * (top - bottom);
      }, 0);
      expect(solid + holes).toBeCloseTo(length * 96);
    }
  });

  it("keeps tall openings under a low ceiling, and open gaps go all the way up", () => {
    expect(openingHeights({ id: "a", type: "window", wallId: "n", offset: 0, width: 30, sill: 60, height: 90 }, 90)).toEqual({ bottom: 60, top: 90 });
    expect(openingHeights({ id: "a", type: "opening", wallId: "n", offset: 0, width: 30 }, 100)).toEqual({ bottom: 0, top: 100 });
  });

  it("covers the inside with floor, never past the walls", () => {
    const f = footprint(room());
    const area = f.reduce((n, r) => n + r.width * r.height, 0);
    expect(area).toBeGreaterThan(194 * 114);
    expect(area).toBeLessThanOrEqual(206 * 126);
    for (const r of f) {
      expect(r.x).toBeGreaterThanOrEqual(-3);
      expect(r.y).toBeGreaterThanOrEqual(-3);
      expect(r.x + r.width).toBeLessThanOrEqual(203);
      expect(r.y + r.height).toBeLessThanOrEqual(123);
    }
    expect(footprint({ walls: [wall("a", [0, 0], [50, 0])], openings: [] })).toEqual([]);
  });

  it("puts each wall where the plan has it", () => {
    const l = room();
    const { walls } = buildStructure(l, paint);
    l.walls.forEach((w, k) => {
      const box = new THREE.Box3().setFromObject(walls[k].full);
      const flat = w.from[1] === w.to[1];
      const middle = box.getCenter(new THREE.Vector3());
      // The open door sticks out of its wall, so only the direction along the wall is compared there.
      if (flat) expect(middle.x).toBeCloseTo(100, 0); else expect(middle.z).toBeCloseTo(60, 0);
      if (w.id !== "mid") expect(flat ? middle.z : middle.x).toBeCloseTo(flat ? w.from[1] : w.from[0], 0);
      expect(box.max.y).toBeCloseTo(DEFAULT_LOOK.ceiling, 0);
    });
  });

  it("opens the door to the same side as the plan's swing", () => {
    for (const hinge of ["start", "end"] as const) for (const swing of ["left", "right"] as const) {
      const l = room();
      Object.assign(l.openings[0], { hinge, swing });
      const box = new THREE.Box3().setFromObject(buildStructure(l, paint).walls[4].full);
      const outX = swing === "left" ? 100 - box.min.x : box.max.x - 100;
      const inX = swing === "left" ? box.max.x - 100 : 100 - box.min.x;
      // "mid" runs down the page, so its left side (-y of the wall) is toward +x.
      expect(Math.max(outX, inX)).toBeGreaterThan(28);
      expect(swing === "left" ? box.max.x - 100 : 100 - box.min.x).toBeGreaterThan(28);
    }
  });
});

describe("furniture in 3D", () => {
  const shapes: (Shape | undefined)[] = [undefined, { kind: "round" }, { kind: "corner", side: 20 }, { kind: "sectional", back: 20, right: { width: 20 } }, { kind: "sectional", back: 20, left: { width: 22 }, right: { width: 18, length: 30 } }];

  it("stays inside its stated size, for every type and shape", () => {
    for (const p of PRESETS) for (const shape of shapes) for (const height of [undefined, 12, 60]) {
      const [width, depth] = shape ? [Math.max(p.width, 60), Math.max(p.depth, 48)] : [p.width, p.depth];
      const item = { type: p.type, label: p.label, layer: p.type === "rug" ? "floor" as const : "standing" as const, width, depth, shape, height };
      const box = new THREE.Box3().setFromObject(buildFurniture(item, paint));
      const name = `${p.type} ${JSON.stringify(shape)} ${height}`;
      expect(box.min.x, name).toBeGreaterThanOrEqual(-width / 2 - 0.05);
      expect(box.max.x, name).toBeLessThanOrEqual(width / 2 + 0.05);
      expect(box.min.z, name).toBeGreaterThanOrEqual(-depth / 2 - 0.05);
      expect(box.max.z, name).toBeLessThanOrEqual(depth / 2 + 0.05);
      expect(box.min.y, name).toBeGreaterThanOrEqual(-0.05);
      expect(box.max.x - box.min.x, name).toBeGreaterThan(width * 0.93);
      if (!height) expect(box.max.y, name).toBeLessThanOrEqual(heightOf(item) + 0.1);
    }
  });

  it("knows a piece by its name when it came from a store", () => {
    expect(modelOf({ type: "custom", label: "Oakley 3-Piece Sectional", layer: "standing" })).toBe("sofa");
    expect(modelOf({ type: "custom", label: "Mystery thing", layer: "standing" })).toBe("block");
  });
});

describe("finishes and fixtures", () => {
  it("can be set and taken back", () => {
    const l = room();
    const look = { ...DEFAULT_LOOK, wall: "#ddeeff" };
    const { layout } = apply(l, { op: "set-look", look });
    expect(layout.look?.wall).toBe("#ddeeff");
    expect(apply(layout, { op: "set-look", look: null }).layout.look).toBeUndefined();
    const sink = { id: "sink", type: "counter", label: "Sink", width: 60, depth: 25, x: 30, y: 13, rotation: 0, layer: "standing" as const, height: 36 };
    expect(apply(l, { op: "set-fixtures", fixtures: [sink] }).layout.fixtures).toEqual([sink]);
  });

  it("refuses colors and heights that make no sense", () => {
    expect(Operation.safeParse({ op: "set-look", look: { ...DEFAULT_LOOK, wall: "red" } }).success).toBe(false);
    expect(Operation.safeParse({ op: "set-look", look: { ...DEFAULT_LOOK, ceiling: 20 } }).success).toBe(false);
  });
});
