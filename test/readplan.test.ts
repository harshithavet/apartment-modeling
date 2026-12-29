import { describe, expect, it } from "vitest";
import { chooseScale, readPrinted } from "../src/core/planscale.ts";
import { readPlan, type Picture } from "../src/core/readplan.ts";

/** Draws made-up plans, at 2 pixels per inch unless told otherwise. */
function canvas(width: number, height: number) {
  const pic: Picture = { width, height, lum: new Uint8Array(width * height).fill(255) };
  const dot = (x: number, y: number, v: number) => { if (x >= 0 && y >= 0 && x < width && y < height) pic.lum[Math.round(y) * width + Math.round(x)] = v; };
  const rect = (x0: number, y0: number, x1: number, y1: number, v = 0) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) dot(x, y, v); };
  const arc = (cx: number, cy: number, r: number, from: number, to: number, v = 150) => {
    for (let a = from; a <= to; a += 0.25) dot(cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180), v);
  };
  return { pic, rect, arc };
}

/** Two rooms, 600 x 400 outside, with a door between them, a front door and a window. */
function twoRooms(ink = 0) {
  const c = canvas(800, 600);
  c.rect(100, 100, 700, 112, ink); c.rect(100, 488, 700, 500, ink); c.rect(100, 100, 112, 500, ink); c.rect(688, 100, 700, 500, ink);
  c.rect(400, 112, 408, 488, ink);
  c.rect(400, 300, 408, 364, 255); // doorway, hinged at the top, opening to the right
  c.arc(408, 300, 62, 0, 90); c.rect(408, 299, 470, 301, 120);
  c.rect(160, 488, 226, 500, 255); // front door, hinged at the left, opening up
  c.arc(160, 488, 64, 270, 360); c.rect(159, 424, 161, 488, 120);
  c.rect(500, 100, 580, 112, 255); // window
  c.rect(500, 101, 580, 103, 120); c.rect(500, 109, 580, 111, 120);
  // Things that are not walls: a counter, a page border and a heading.
  c.rect(112, 200, 150, 202, 90); c.rect(150, 112, 152, 202, 90);
  c.rect(5, 5, 795, 7, 0); c.rect(5, 5, 7, 595, 0);
  for (let i = 0; i < 6; i++) c.rect(120 + i * 30, 30, 128 + i * 30, 60, 0);
  return c.pic;
}
const openings = (pic: Picture) => readPlan(pic)!.walls.flatMap((w) => w.openings.map((o) => {
  const flat = w.from[1] === w.to[1];
  return { type: o.type, hinge: o.hinge, swing: o.swing, at: (flat ? w.from[0] : w.from[1]) + o.offset, width: o.width };
}));

describe("reading walls from a picture", () => {
  it("finds the outline, and ignores text, borders and counters", () => {
    const r = readPlan(twoRooms())!;
    expect(r.box).toEqual({ x0: 100, y0: 100, x1: 700, y1: 500 });
    expect(r.area).toBe(600 * 400);
    expect(new Set(r.walls.map((w) => w.thickness))).toEqual(new Set([12, 8]));
    expect(r.rooms).toHaveLength(2);
  });
  it("finds doors with the way they open, and windows", () => {
    const found = openings(twoRooms());
    expect(found).toHaveLength(3);
    expect(found).toContainEqual({ type: "door", hinge: "start", swing: "left", at: 300, width: 64 });
    expect(found).toContainEqual({ type: "door", hinge: "start", swing: "left", at: 160, width: 66 });
    expect(found).toContainEqual({ type: "window", hinge: undefined, swing: undefined, at: 500, width: 80 });
  });
  it("ignores bold lettering inside a room", () => {
    const c = canvas(800, 600);
    for (const [x0, y0, x1, y1] of [[100, 100, 700, 104], [100, 496, 700, 500], [100, 100, 104, 500], [696, 100, 700, 500]]) c.rect(x0, y0, x1, y1);
    for (let i = 0; i < 6; i++) c.rect(300 + i * 16, 290, 304 + i * 16, 308);
    expect(readPlan(c.pic)!.walls).toHaveLength(4);
  });
  it("reads gray walls", () => {
    expect(readPlan(twoRooms(140))!.area).toBe(600 * 400);
  });
  it("keeps the notch in an L-shaped outline outside", () => {
    const c = canvas(900, 900);
    for (const [x0, y0, x1, y1] of [[100, 100, 800, 112], [100, 100, 112, 800], [788, 100, 800, 400], [400, 388, 800, 400], [400, 388, 412, 800], [100, 788, 412, 800]]) c.rect(x0, y0, x1, y1);
    expect(readPlan(c.pic)!.area).toBe(700 * 300 + 312 * 400);
  });
  it("gives up on pictures without walls", () => {
    expect(readPlan(canvas(400, 400).pic)).toBeNull();
    const c = canvas(400, 400);
    c.rect(50, 50, 350, 52); c.rect(50, 350, 350, 352);
    expect(readPlan(c.pic)).toBeNull();
  });
});

describe("reading printed sizes", () => {
  it.each<[string, number | null, [number, number][]]>([
    ["2 BEDROOM - 2 BATH\n1,250 2\nLiving\n16 X 14\nPatio 5 x 12", 1250, [[16, 14], [5, 12]]],
    ["Total 905 sq. ft.\nBedroom 12'6\" x 11'", 905, [[12.5, 11]]],
    ["850 SF | BR 10'-0\" X 12'-3\"", 850, [[10, 12.25]]],
    ["Kitchen 3.5 m x 4 m, 72 m²", 72 * 10.764, [[3.5 * 3.2808, 4 * 3.2808]]],
    ["Rent $1,950. Call 555 1234. 24 x 7 support", null, [[24, 7]]],
    ["", null, []],
  ])("%j", (text, area, sizes) => {
    const r = readPrinted(text);
    if (area === null) expect(r.area).toBeNull(); else expect(r.area).toBeCloseTo(area, 1);
    expect(r.sizes).toHaveLength(sizes.length);
    sizes.forEach((s, i) => s.forEach((n, k) => expect(r.sizes[i][k]).toBeCloseTo(n, 2)));
  });
});

describe("choosing the scale", () => {
  const plan = readPlan(twoRooms())!; // 300 x 200 in, so 416.7 sq ft; rooms of 12 x 15.7 and 11.7 x 15.7 ft
  it("uses the printed area", () => {
    const s = chooseScale(plan, { area: 417, sizes: [] })!;
    expect(s.from).toBe("area");
    expect(s.inchesPerPixel).toBeCloseTo(0.5, 2);
  });
  it("uses room sizes when the area is missing or can't be right", () => {
    for (const area of [null, 4170]) {
      const s = chooseScale(plan, { area, sizes: [[12, 15.7], [15.7, 11.7]] })!;
      expect(s.from).toBe("sizes");
      expect(s.inchesPerPixel).toBeCloseTo(0.5, 1);
    }
  });
  it("falls back to door widths, and says so", () => {
    expect(chooseScale(plan, { area: null, sizes: [] })).toMatchObject({ from: "doors", inchesPerPixel: expect.closeTo(0.5, 1) });
  });
  it("won't guess from nothing", () => {
    expect(chooseScale({ walls: [], area: null, rooms: [] }, { area: 900, sizes: [[10, 12]] })).toBeNull();
  });
});
