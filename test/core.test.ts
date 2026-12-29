import { describe, expect, it } from "vitest";
import { bounds, doorSwing, roomOf, warnings } from "../src/core/geometry.ts";
import { Layout, type Item } from "../src/core/schema.ts";
import { apply, blankLayout, ConflictError } from "../src/core/operations.ts";

const item = (over: Partial<Item> = {}): Item => ({
  id: "box-1", type: "box", label: "Box", width: 40, depth: 20, x: 50, y: 50, rotation: 0, layer: "standing", ...over,
});
const unit = (): Layout => ({
  ...blankLayout(),
  rooms: [
    { id: "living", name: "Living", points: [[0, 0], [144, 0], [144, 180], [0, 180]] },
    { id: "bedroom", name: "Bedroom", points: [[148.5, 0], [268.5, 0], [268.5, 180], [148.5, 180]] },
  ],
  walls: [{ id: "mid", from: [146.25, 0], to: [146.25, 180], thickness: 4.5 }],
  openings: [{ id: "door", type: "door", wallId: "mid", offset: 120, width: 32, hinge: "start", swing: "left" }],
});
const kinds = (l: Layout) => warnings(l).map((w) => w.kind);

describe("geometry", () => {
  it("rotates bounds about the center", () => {
    const b = bounds(item({ rotation: 90 }));
    expect([b.left, b.top, b.right, b.bottom].map((n) => Math.round(n * 1e6) / 1e6)).toEqual([40, 30, 60, 70]);
  });
  it("flags overlap, not touching, and exempts rugs", () => {
    const l = blankLayout();
    l.furniture = [item(), item({ id: "box-2", x: 90 })];
    expect(kinds(l)).toEqual([]);
    l.furniture[1].x = 89;
    expect(kinds(l)).toEqual(["overlap"]);
    l.furniture[1].layer = "floor";
    expect(kinds(l)).toEqual([]);
  });
  it("does not flag rotated items whose bounds alone overlap", () => {
    const l = blankLayout();
    l.furniture = [item({ rotation: 45 }), item({ id: "box-2", x: 72, y: 28, rotation: 45 })];
    expect(kinds(l)).toEqual([]);
  });
  it("opens a left-swing door to the left of the wall direction", () => {
    const l = unit();
    const [x, y] = doorSwing(l.openings[0], l.walls[0]).at(-1)!;
    expect([x, y]).toEqual([178.25, 120]);
  });
  it("flags walls, doors and outside, but not items in a doorway gap", () => {
    const l = unit();
    l.furniture = [item({ x: 140 })];
    expect(kinds(l)).toEqual(["wall"]);
    l.furniture = [item({ x: 175, y: 135 })];
    expect(kinds(l)).toEqual(["door"]);
    l.furniture = [item({ x: 400 })];
    expect(kinds(l)).toEqual(["outside"]);
  });
  it("finds rooms, including L shapes", () => {
    const l = unit();
    expect(roomOf(l, item({ x: 200 }))?.id).toBe("bedroom");
    l.rooms = [{ id: "ell", name: "L", points: [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]] }];
    expect(roomOf(l, item({ x: 20, y: 80 }))?.id).toBe("ell");
    expect(roomOf(l, item({ x: 80, y: 80 }))).toBeUndefined();
  });
});

describe("schema", () => {
  it("rejects broken references", () => {
    expect(Layout.safeParse(unit()).success).toBe(true);
    const missing = unit(); missing.openings[0].wallId = "nope";
    const long = unit(); long.openings[0].offset = 170;
    const dup = unit(); dup.furniture = [item({ id: "mid" })];
    for (const l of [missing, long, dup]) expect(Layout.safeParse(l).success).toBe(false);
  });
});

describe("operations", () => {
  const { id: _, ...fresh } = item();
  const run = (l: Layout, ...ops: unknown[]) => ops.reduce<Layout>((acc, op) => apply(acc, op).layout, l);

  it("adds, moves, updates and removes, bumping the revision", () => {
    const l = run(blankLayout(),
      { op: "add", item: fresh }, { op: "add", item: fresh },
      { op: "move", id: "box-1", x: 10, rotation: -90 },
      { op: "update", id: "box-1", changes: { color: "#ff0000" } },
      { op: "remove", id: "box-2" });
    expect(l.revision).toBe(5);
    expect(l.furniture).toEqual([item({ x: 10, rotation: 270, color: "#ff0000" })]);
  });
  it("rejects stale and invalid edits without touching the layout", () => {
    const l = run(blankLayout(), { op: "add", item: fresh });
    const before = structuredClone(l);
    expect(() => apply(l, { op: "move", id: "box-1", x: 1, expected: { x: 49 } })).toThrow(ConflictError);
    expect(() => apply(l, { op: "update", id: "box-1", changes: { width: -5 } })).toThrow();
    expect(() => apply(l, { op: "add", item: { ...fresh, id: "box-1" } })).toThrow(/duplicate/);
    expect(l).toEqual(before);
  });
});
