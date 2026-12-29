import { describe, expect, it } from "vitest";
import { structureAt, wallCorners, warnings } from "../src/core/geometry.ts";
import { apply, blankLayout } from "../src/core/operations.ts";
import type { Layout } from "../src/core/schema.ts";
import { snap } from "../src/web/drag.ts";
import { snapCorner } from "../src/web/trace.ts";

const run = (l: Layout, ...ops: unknown[]) => ops.reduce<Layout>((acc, op) => apply(acc, op).layout, l);
const wall = (from: number[], to: number[]) => ({ op: "add-wall", wall: { from, to, thickness: 4 } });
const plan = () => run(blankLayout(), wall([0, 0], [200, 0]), wall([200, 0], [200, 100]),
  { op: "add-opening", opening: { type: "door", wallId: "wall-1", offset: 50, width: 32, hinge: "start", swing: "right" } });

describe("drawing walls", () => {
  it("keeps nearly straight walls straight, in whole inches", () => {
    expect(snapCorner(blankLayout(), [100.4, 3], [0, 0], 2, false)).toEqual([100, 0]);
    expect(snapCorner(blankLayout(), [-2, 80.6], [0, 0], 1, false)).toEqual([0, 81]);
    expect(snapCorner(blankLayout(), [50.2, 49.8], [0, 0], 1, false)).toEqual([50, 50]);
  });
  it("joins existing corners and lines up with them", () => {
    expect(snapCorner(plan(), [198.5, 101], [0, 100], 3, false)).toEqual([200, 100]);
    expect(snapCorner(plan(), [1, 98.5], [0, 0], 3, false)).toEqual([0, 100]);
  });
  it("leaves the point alone when snapping is off", () => {
    expect(snapCorner(plan(), [100.4, 13.3], [0, 0], 3, true)).toEqual([100.4, 13.3]);
  });
});

describe("walls and openings", () => {
  it("finds what was tapped", () => {
    expect(structureAt(plan(), [60, 3], 2)?.opening?.id).toBe("door-1");
    expect(structureAt(plan(), [150, 3], 2)).toMatchObject({ wall: { id: "wall-1" }, opening: undefined });
    expect(structureAt(plan(), [100, 50], 2)).toBeNull();
  });
  it("squares off joined ends only", () => {
    const l = plan();
    expect(l.walls.map((w) => wallCorners(l, w).length)).toEqual([1, 1]);
  });
  it("removes a wall's doors with it, and refuses doors that don't fit", () => {
    expect(run(plan(), { op: "remove-wall", id: "wall-1" })).toMatchObject({ walls: [{ id: "wall-2" }], openings: [] });
    expect(() => run(plan(), { op: "update-opening", id: "door-1", changes: { offset: 190 } })).toThrow(/does not fit/);
    expect(() => run(plan(), { op: "update-wall", id: "wall-1", changes: { to: [60, 0] } })).toThrow(/does not fit/);
  });
  it("snaps furniture to the wall's face and warns about walls and doors", () => {
    const sofa = { id: "s", type: "sofa", label: "Sofa", width: 60, depth: 30, x: 150, y: 19, rotation: 0, layer: "standing" as const };
    expect(snap(plan(), sofa, 4).y).toBe(17);
    const kinds = (x: number, y: number) => warnings(run(plan(), { op: "add", item: { ...sofa, x, y } })).map((w) => w.kind);
    expect(kinds(150, 17)).toEqual([]);
    expect(kinds(150, 10)).toEqual(["wall"]);
    expect(kinds(70, 20)).toEqual(["door"]);
  });
  it("sets and clears the picture", () => {
    const background = { imageId: "1700000000000-0a1b2c3d", x: 0, y: 0, width: 480, height: 300, opacity: 0.6 };
    const l = run(blankLayout(), { op: "set-background", background });
    expect(l.background).toEqual(background);
    expect("background" in run(l, { op: "set-background", background: null })).toBe(false);
  });
});
