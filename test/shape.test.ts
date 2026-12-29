import { describe, expect, it } from "vitest";
import { findShape, looseSizes } from "../src/core/findshape.ts";
import { bounds, warnings } from "../src/core/geometry.ts";
import { apply, blankLayout, mergeLibrary } from "../src/core/operations.ts";
import { findSizes } from "../src/core/product.ts";
import type { Item, Layout, Shape } from "../src/core/schema.ts";
import { flip, localOutline, shapeProblem } from "../src/core/shape.ts";
import { feetInches, spaces } from "../src/core/spaces.ts";
import { snap } from "../src/web/drag.ts";

const L: Shape = { kind: "sectional", back: 38, right: { width: 34 } };
const piece = (id: string, width: number, depth: number, x: number, y: number, extra: Partial<Item> = {}): Item =>
  ({ id, type: "sofa", label: id, width, depth, x, y, rotation: 0, layer: "standing", ...extra });
const plan = (furniture: Item[]): Layout => ({ ...blankLayout(), furniture });
const clash = (...items: Item[]) => warnings(plan(items)).some((w) => w.kind === "overlap");

describe("shapes", () => {
  const sofa = piece("sofa", 110, 90, 0, 0, { shape: L });
  it("leaves the notch of an L free", () => {
    expect(clash(sofa, piece("table", 40, 24, -30, 20))).toBe(false);
    expect(clash(sofa, piece("table", 40, 24, 30, 20))).toBe(true); // on the long part
    expect(clash(sofa, piece("table", 40, 24, -30, -20))).toBe(true); // on the main part
  });
  it("turns with the piece", () => {
    const turned = { ...sofa, rotation: 90 }; // the main part is now on the right, the long part at the bottom
    expect(clash(turned, piece("table", 24, 40, -20, -30))).toBe(false);
    expect(clash(turned, piece("table", 24, 40, -20, 30))).toBe(true);
  });
  it("handles a U, a corner and a round piece", () => {
    const u = piece("u", 140, 100, 0, 0, { shape: { kind: "sectional", back: 40, left: { width: 44, length: 70 }, right: { width: 44 } } });
    expect(clash(u, piece("t", 40, 40, 0, 25))).toBe(false);
    expect(clash(u, piece("t", 30, 20, -50, 35))).toBe(false); // past the shorter left side
    expect(clash(u, piece("t", 30, 20, 50, 35))).toBe(true);
    const corner = piece("c", 50, 50, 0, 0, { shape: { kind: "corner", side: 0 } });
    expect(clash(corner, piece("t", 10, 10, 15, 15))).toBe(false);
    expect(clash(corner, piece("t", 10, 10, -15, -15))).toBe(true);
    const round = piece("r", 48, 48, 0, 0, { shape: { kind: "round" } });
    expect(clash(round, piece("t", 10, 10, 25, 25))).toBe(false);
    expect(clash(round, piece("t", 10, 10, 25, 0))).toBe(true);
  });
  it("measures only the real outline at an angle", () => {
    const b = bounds({ ...sofa, rotation: 45 });
    const full = bounds({ ...sofa, shape: undefined, rotation: 45 });
    expect(b.right).toBeCloseTo(full.right); // the back right corner is solid
    expect(b.left).toBeGreaterThan(full.left + 5); // the front left one isn't
  });
  it("snaps a table to the inside of the notch", () => {
    const table = piece("table", 40, 24, -2, 8);
    const at = snap(plan([sofa, table]), table, 6);
    expect(at).toEqual({ x: 55 - 34 - 20, y: -45 + 38 + 12 });
  });
  it("flips, and rejects impossible shapes", () => {
    expect(flip(L)).toEqual({ kind: "sectional", back: 38, left: { width: 34 } });
    expect(localOutline({ width: 110, depth: 90, shape: L })).toHaveLength(6);
    expect(shapeProblem({ width: 110, depth: 90, shape: L })).toBeNull();
    for (const [w, d] of [[30, 90], [110, 30]]) expect(shapeProblem({ width: w, depth: d, shape: L })).not.toBeNull();
    expect(() => apply(plan([sofa]), { op: "update", id: "sofa", changes: { depth: 30 } })).toThrow(/shallower/);
  });
  it("treats a changed shape as a conflict", () => {
    const op = { op: "update", id: "sofa", changes: { width: 112 } };
    expect(apply(plan([sofa]), { ...op, expected: { shape: { right: { width: 34 }, back: 38, kind: "sectional" } } }).item?.width).toBe(112);
    expect(() => apply(plan([sofa]), { ...op, expected: { shape: flip(L) } })).toThrow(/someone else/);
  });
});

describe("reading shapes from pages", () => {
  const read = (name: string, text: string) => {
    const s = findSizes(text)[0];
    return s && findShape(name, text, s);
  };
  it("builds an L from its pieces, not from the seat", () => {
    expect(read("Nova 2-Pc. Sectional", `Nova 2-Pc. Sectional\nDimensions\n110.0"W × 92.0"D × 38.0"H\nOrientation\nRight-Facing\nLeft-Facing\nChaise Depth (in)\n76.0"
Nova Right Arm Facing Corner Chaise in Gray\n34.0"W x 92.0"D x 38.0"H\nNova Left Arm Facing Sofa in Gray\n76.0"W x 38.0"D x 38.0"H`))
      .toEqual({ shape: L, width: 110, depth: 92, from: "page", sideKnown: true });
  });
  it("builds a U, turning the corner sofa", () => {
    expect(read("Vale 3-Pc. Chaise Sectional", `140.0"W × 100.0"D × 40.0"H\nVale Right Arm Facing Corner Sofa\n100.0"W x 42.0"D x 40.0"H
Vale Armless Loveseat With Foam Cushion\n54.0"W x 42.0"D x 40.0"H\nVale Left Arm Facing Chaise\n44.0"W x 70.0"D x 40.0"H`)?.shape)
      .toEqual({ kind: "sectional", back: 42, left: { width: 44, length: 70 }, right: { width: 42 } });
  });
  it("handles a separate corner wedge", () => {
    expect(read("Reclining Sectional", `Overall: 116" W x 116" D x 40" H\nLeft-arm facing loveseat: 78" W x 38" D\nCorner wedge: 38" W x 38" D\nRight-arm facing loveseat: 78" W x 38" D`)?.shape)
      .toMatchObject({ kind: "sectional", back: 38, right: { width: 38 } });
  });
  it("corrects a desk listed without its return", () => {
    expect(read("Harbor L-Desk", `96.0"W × 28.0"D × 30.0"H\nDESK\n68.0"W x 28.0"D x 30.0"H\nRIGHT HAND FACING RETURN\n44.0"W x 28.0"D x 30.0"H`))
      .toMatchObject({ width: 96, depth: 44, from: "page", shape: { back: 28, right: { width: 28 } } });
    expect(read("Harbor L-Shaped Desk", `60" W x 75" D x 31" H\nDesk: 60" W x 28" D\nReturn: 47.25" W x 21" D`))
      .toMatchObject({ depth: 75, from: "page", sideKnown: false, shape: { back: 28, right: { width: 21 } } });
  });
  it("marks a guess as an estimate", () => {
    expect(read("Cove L-Shaped Desk", `65.0"W × 59.0"D × 30.0"H`)).toMatchObject({ from: "estimate", sideKnown: false, shape: { kind: "sectional", back: 24 } });
    expect(read("Sofa with Left Chaise", `98"W x 66"D x 36"H`)).toMatchObject({ from: "estimate", sideKnown: true, shape: { left: { width: 36 } } });
    expect(read("Corner Computer Desk", `48"W x 48"D x 30"H`)).toMatchObject({ from: "estimate", shape: { kind: "corner" } });
    // Pieces that don't add up aren't used.
    expect(read("Sectional", `120"W x 90"D x 38"H\nRight Arm Facing Chaise\n34"W x 90"D\nLeft Arm Facing Sofa\n60"W x 38"D`)?.from).toBe("estimate");
  });
  it("knows round tables, and leaves plain pieces alone", () => {
    expect(read("Pedestal Table", 'Diameter: 48"\nHeight: 30"')?.shape).toEqual({ kind: "round" });
    expect(read("Round Rug", "96 in x 96 in")?.shape).toEqual({ kind: "round" });
    for (const [n, t] of [["Oak Desk", '55"W x 28"D'], ["Maggie Sofa", '96"W x 40"D'], ["Chaise Lounge", '66"W x 30"D'], ["Sofa with corner blocks", '84"W x 38"D']]) expect(read(n, t), n).toBeNull();
  });
  it("lists loose numbers from a drawing", () => {
    expect(looseSizes('113"\n90"\n38 "\n$899 5% 4')).toEqual([113, 90, 38]);
  });
});

describe("my furniture", () => {
  const { x: _x, y: _y, rotation: _r, ...saved } = piece("a", 110, 90, 0, 0, { shape: L, url: "https://a.com/x" });
  const { id: _id, ...fresh } = saved;
  it("saves once, removes, and leaves the plan alone", () => {
    const one = apply(plan([piece("a", 10, 10, 0, 0)]), { op: "save-piece", piece: fresh });
    expect(one.id).toBe("sofa-1");
    const again = apply(one.layout, { op: "save-piece", piece: fresh });
    expect(again.layout.library).toHaveLength(1);
    expect(apply(again.layout, { op: "save-piece", piece: { ...fresh, width: 112 } }).layout.library).toHaveLength(2);
    const gone = apply(again.layout, { op: "remove-piece", id: "sofa-1" });
    expect([gone.layout.library, gone.layout.furniture.length]).toEqual([[], 1]);
    expect(() => apply(gone.layout, { op: "remove-piece", id: "sofa-1" })).toThrow();
  });
  it("survives restoring an older layout", () => {
    expect(mergeLibrary([saved], undefined)).toEqual([saved]);
    expect(mergeLibrary([saved], [{ ...saved, width: 5 }, { ...saved, id: "b" }]).map((p) => [p.id, p.width])).toEqual([["a", 110], ["b", 110]]);
  });
});

describe("room sizes", () => {
  const wall = (id: string, ax: number, ay: number, bx: number, by: number, thickness = 6) => ({ id, from: [ax, ay] as [number, number], to: [bx, by] as [number, number], thickness });
  const outer = [wall("n", 0, 0, 300, 0), wall("s", 0, 200, 300, 200), wall("w", 0, 0, 0, 200), wall("e", 300, 0, 300, 200)];
  const sizes = (walls: ReturnType<typeof wall>[]) => spaces({ walls, openings: [] }).map((s) => [s.width, s.height]);
  it("measures between wall faces", () => {
    expect(sizes([...outer, wall("m", 180.4, 0, 180.4, 200, 4)])).toEqual([[expect.closeTo(175.4), 194], [expect.closeTo(114.6), 194]]);
  });
  it("splits rooms joined by an open gap", () => {
    expect(sizes([...outer, wall("m", 180, 0, 180, 120, 4)]).length).toBe(2);
  });
  it("skips closets and open outlines", () => {
    expect(sizes([...outer, wall("m", 270, 0, 270, 200, 4)])).toHaveLength(1);
    expect(sizes(outer.slice(0, 3))).toEqual([]);
  });
  it("writes feet and inches", () => {
    expect([148.2, 143.7, 5].map(feetInches)).toEqual(["12' 4\"", "12' 0\"", "0' 5\""]);
  });
});
