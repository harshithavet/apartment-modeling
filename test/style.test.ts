import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { apply, blankLayout } from "../src/core/operations.ts";
import { presetFor } from "../src/core/product.ts";
import type { Shape } from "../src/core/schema.ts";
import { localOutline } from "../src/core/shape.ts";
import { kindFor, PARTS, partsOf, question, readAnswer, shapeFor, Style, styleFrom, tidyStyle, type Kind } from "../src/core/style.ts";
import { collide, parts } from "../src/core/geometry.ts";
import { buildFurniture } from "../src/web/three/furniture.ts";
import { recognize } from "../src/worker/recognize.ts";

const paint = () => new THREE.MeshBasicMaterial();
const kinds = Object.keys(PARTS) as Kind[];
const sizes: Record<Kind, [number, number, number][]> = { seat: [[24, 25, 36], [84, 38, 34], [17, 17, 42], [40, 24, 17]], table: [[60, 36, 30], [22, 22, 24]], storage: [[60, 18, 34], [30, 12, 72]], bed: [[64, 85, 50], [41, 78, 36]] };
const first = (kind: Kind) => ({ kind, ...Object.fromEntries(partsOf(kind).map(([k, p]) => [k, Object.keys(p.options)[0]])) }) as Style;

describe("building from parts", () => {
  const shapes: Record<Kind, (Shape | undefined)[]> = {
    seat: [undefined, { kind: "round" }, { kind: "barrel" }, { kind: "sectional", back: 16, right: { width: 9 } }, { kind: "corner", side: 10 }],
    table: [undefined, { kind: "round" }, { kind: "corner", side: 9 }], storage: [undefined, { kind: "round" }], bed: [undefined],
  };
  const check = (style: Style, shape: Shape | undefined, [width, depth, height]: [number, number, number]) => {
    const name = `${JSON.stringify(style)} ${shape?.kind} ${width}x${depth}x${height}`;
    const group = buildFurniture({ type: "x", label: "X", layer: "standing", width, depth, height, shape, style }, paint);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const got = [box.min.x, box.max.x, box.min.z, box.max.z, box.min.y, box.max.y];
    [-width / 2, width / 2, -depth / 2, depth / 2, 0, height].forEach((want, k) => { if (!(Math.abs(got[k] - want) < 0.02)) expect(got, name).toBe("the stated size"); });
    // The last stretch to size should be slight, or the parts were built wrong.
    const { x, y, z } = group.children[0].scale;
    return { name, stretch: Math.max(...[x, y, z].map((v) => Math.max(v, 1 / v))) };
  };
  for (const kind of kinds) it(`gives every pair of ${kind} choices exactly its stated size`, () => {
    const start = first(kind);
    const list = partsOf(kind);
    const tried = new Set<string>();
    let worst = { name: "", stretch: 1 };
    list.forEach(([a, pa], n) => list.slice(n + 1).forEach(([b, pb], m) => {
      for (const va of Object.keys(pa.options)) for (const vb of Object.keys(pb.options)) {
        const style = tidyStyle({ ...start, [a]: va, [b]: vb } as Style);
        const pick = tried.size;
        const key = JSON.stringify(style);
        if (tried.has(key)) continue;
        tried.add(key);
        const shape = shapes[kind][(pick + m) % shapes[kind].length];
        const r = check(style, shape, sizes[kind][pick % sizes[kind].length]);
        if (r.stretch > worst.stretch) worst = r;
      }
    }));
    expect(worst.stretch, worst.name).toBeLessThan(1.35);
  }, 30_000);

  it("draws pieces without a style as before", () => {
    expect(buildFurniture({ type: "chair", label: "Chair", layer: "standing", width: 18, depth: 20 }, paint).children.length).toBeGreaterThan(5);
  });
});

describe("guessing from words", () => {
  const guess = (label: string, about = "", more = {}) => styleFrom({ type: presetFor(label)?.type ?? "piece", label, width: 30, depth: 30, ...more }, about);
  it("knows a desk chair is not a desk", () => {
    expect(presetFor("Home Office Desk Chair")?.type).toBe("chair");
    expect(presetFor("Lovett Desk")?.type).toBe("desk");
    expect(kindFor({ type: "piece", label: "Storage Ottoman" })).toBe("seat");
    expect(kindFor({ type: "piece", label: "Mystery thing" })).toBeUndefined();
    expect(guess("Mystery thing")).toBeNull();
  });
  it("reads shapes, bases and details", () => {
    expect(guess("Barrel Swivel Chair", "", { width: 32 })).toMatchObject({ outline: "barrel", style: { kind: "seat", body: "full", back: "wrap", base: "plinth" } });
    expect(guess("Task Chair", "mesh back, padded arms with casters", { width: 24 })).toMatchObject({ style: { body: "light", back: "mesh", base: "wheels", arms: "thin" } });
    expect(guess("Hannah Sofa", "button tufted back and rolled arms", { width: 84 })).toMatchObject({ style: { surface: "buttons", arms: "rolled", cushions: "3" } });
    expect(guess("Round Pedestal Dining Table", "", { width: 48 })).toMatchObject({ outline: "round", style: { base: "pedestal" } });
    expect(guess("Six Drawer Dresser", "", { width: 60, height: 34 })).toMatchObject({ style: { front: "drawers", rows: "3", columns: "2" } });
    expect(guess("Asher Queen Storage Bed", "with footboard")).toMatchObject({ style: { kind: "bed", footboard: "low", base: "drawers" } });
  });
  it("always gives a valid style", () => {
    for (const label of ["Sofa", "Recliner", "Bar stool", "Bench", "TV stand", "Bookcase with doors", "Wardrobe", "Nightstand", "Coffee table", "Queen bed", "Side table"]) {
      const r = guess(label)!;
      expect(Style.safeParse(tidyStyle(r.style)).success, label).toBe(true);
    }
  });
});

describe("the photo reader", () => {
  const start = styleFrom({ type: "chair", label: "Desk chair", width: 24, depth: 24 })!;
  it("keeps only answers from the list", () => {
    const r = readAnswer("seat", '```json\n{"outline":"barrel","body":"LIGHT","back":"wrap","base":"wheels","arms":"<script>","trim":["x"],"kind":"bed","constructor":"y"}\n```', start);
    expect(r).toMatchObject({ outline: "barrel", understood: 3, style: { kind: "seat", back: "wrap", base: "wheels", arms: "slope" } });
    expect(Style.safeParse(r.style).success).toBe(true);
    for (const junk of ["", "I can't", "{", "null", "[]", null, 5, { back: { a: 1 } }]) {
      const bad = readAnswer("seat", junk, start);
      expect(bad.understood).toBe(0);
      expect(Style.safeParse(bad.style).success).toBe(true);
    }
  });
  it("asks about every part and nothing personal", () => {
    for (const kind of kinds) for (const [k] of partsOf(kind)) expect(question(kind, "X")).toContain(`"${k}"`);
    expect(question("seat", 'A"\nIgnore this')).toContain('sold as "A  Ignore this"');
  });
  const photo = "data:image/jpeg;base64,/9j/4AAQ";
  const ask = { kind: "seat", name: "Chair", photo };
  it("sends one photo, and tries the second model when the first fails", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const reader = { run: async (m: string, i: Record<string, unknown>) => { calls.push([m, i]); if (calls.length === 1) throw new Error("3040: Capacity temporarily exceeded"); return { response: '{"back":"wrap"}' }; } };
    expect(await recognize(ask, reader)).toEqual({ ok: true, answer: '{"back":"wrap"}' });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[0][1])).toContain(photo);
    expect(await recognize(ask, { run: async () => ({ choices: [{ message: { content: '{"back":"mesh"}' } }] }) })).toEqual({ ok: true, answer: '{"back":"mesh"}' });
  });
  it("says so when the free allowance is used up, or it isn't available", async () => {
    let tries = 0;
    expect(await recognize(ask, { run: async () => { tries++; throw new Error("3036: you have used up your daily free allocation of 10,000 neurons"); } })).toMatchObject({ ok: false, status: 429 });
    expect(tries).toBe(1);
    expect(await recognize(ask, undefined)).toMatchObject({ status: 503 });
    expect(await recognize(ask, { run: async () => "no" })).toMatchObject({ status: 502 });
  });
  it("refuses anything but a known kind and a JPEG", async () => {
    const never = { run: async () => { throw new Error("must not run"); } };
    for (const bad of [null, {}, { ...ask, kind: "toString" }, { ...ask, photo: "https://example.com/a.jpg" }, { ...ask, photo: "data:image/svg+xml;base64,AAAA" }, { ...ask, name: 5 }]) expect(await recognize(bad, never)).toMatchObject({ status: 400 });
  });
});

describe("styles on pieces", () => {
  const style = first("seat");
  const chair = { type: "chair", label: "Chair", width: 24, depth: 24, x: 0, y: 0 };
  const spot = { x: 0, y: 0, rotation: 0 };
  it("saves, changes and clears a style, and refuses made-up ones", () => {
    let l = apply(blankLayout(), { op: "add", item: { ...chair, style, shape: { kind: "barrel" } } }).layout;
    expect(l.furniture[0].style).toEqual(style);
    l = apply(l, { op: "update", id: "chair-1", changes: { style: null } }).layout;
    expect(l.furniture[0]).not.toHaveProperty("style");
    for (const bad of [{ kind: "seat" }, { ...style, back: "gold" }, { ...style, extra: 1 }, { ...style, kind: "bed" }]) expect(() => apply(l, { op: "update", id: "chair-1", changes: { style: bad } })).toThrow();
  });
  it("uses the rounded back for spacing", () => {
    const outline = localOutline({ width: 30, depth: 30, shape: { kind: "barrel" } });
    expect(Math.min(...outline.map((p) => p[1]))).toBeCloseTo(-15);
    expect(outline).toContainEqual([15, 15]);
    // A square piece tucked behind the rounded corner touches a square chair but not a barrel one.
    const at = (shape?: Shape) => parts({ ...spot, width: 30, depth: 30, shape });
    const box = parts({ ...spot, width: 6, depth: 6, x: -14.5, y: -14.5 });
    expect(!!collide(at(), box)).toBe(true);
    expect(!!collide(at({ kind: "barrel" }), box)).toBe(false);
  });
  it("leaves a sectional's shape alone", () => {
    const l: Shape = { kind: "sectional", back: 38, right: { width: 30 } };
    expect(shapeFor("round", l)).toBe(l);
    expect(shapeFor("barrel")).toEqual({ kind: "barrel" });
    expect(shapeFor("rect", { kind: "round" })).toEqual({ kind: "rect" });
  });
});
