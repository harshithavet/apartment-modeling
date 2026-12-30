import { describe, expect, it } from "vitest";
import { colors, corners, cutout, filled, flatten, materialFrom, unusedDesigns, type Picture } from "../src/core/design.ts";
import { apply, blankLayout } from "../src/core/operations.ts";
import { fullSize, pickPhotos, type PhotoLink } from "../src/core/photos.ts";
import type { Pt } from "../src/core/geometry.ts";
import { fetchPhoto } from "../src/worker/product.ts";

type RGB = [number, number, number];
const picture = (width: number, height: number, at: (x: number, y: number) => RGB): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...at(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
};
const channels = (hex: string) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
const near = (hex: string | undefined, rgb: RGB, by = 12) => channels(hex ?? "#000000").forEach((v, k) => expect(Math.abs(v - rgb[k]), `${hex} vs ${rgb}`).toBeLessThan(by));

describe("reading a design", () => {
  it("finds the body and leg colors, ignoring the background, gaps and shadow", () => {
    const p = picture(200, 200, (x, y) => {
      if (y > 170 && y < 180 && x > 40 && x < 160) return [225, 225, 226]; // floor shadow
      if (x < 30 || x > 170 || y < 30 || y > 170) return [255, 255, 255];
      if (y > 130) return x < 45 || x > 155 ? [150, 90, 50] : [255, 255, 255];
      return y > 125 ? [45, 60, 35] : [70, 95, 55];
    });
    const found = colors(p, cutout(p));
    near(found.main, [70, 95, 55]);
    near(found.accent, [150, 90, 50]);
  });

  it("keeps white furniture on a white background", () => {
    const p = picture(200, 200, (x, y) => (x > 30 && x < 170 && y > 30 && y < 170 ? (y > 150 ? [40, 40, 42] : [236, 235, 232]) : [255, 255, 255]));
    const cut = cutout(p);
    expect(cut.plain).toBe(true);
    near(colors(p, cut).main, [236, 235, 232]);
  });

  it("finds a tilted rug's corners and straightens it", () => {
    const quad: [Pt, Pt, Pt, Pt] = [[60, 40], [330, 55], [345, 360], [50, 350]];
    const inside = (x: number, y: number) => quad.every(([ax, ay], k) => { const [bx, by] = quad[(k + 1) % 4]; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0; });
    // Red, green, blue and yellow quarters.
    const p = picture(400, 400, (x, y) => (!inside(x, y) ? [250, 250, 250] : x < 196 ? (y < 201 ? [200, 0, 0] : [0, 0, 200]) : y < 201 ? [0, 200, 0] : [200, 200, 0]));
    const cut = cutout(p);
    const found = corners(p, cut);
    found.forEach((c, k) => expect(Math.hypot(c[0] - quad[k][0], c[1] - quad[k][1])).toBeLessThan(6));
    expect(filled(p, cut, found)).toBeGreaterThan(0.95);
    const flat = flatten(p, found, 40, 50);
    const at = (x: number, y: number) => [...flat.data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)];
    expect([at(4, 4), at(35, 4), at(35, 45), at(4, 45)]).toEqual([[200, 0, 0], [0, 200, 0], [200, 200, 0], [0, 0, 200]]);
  });

  it("knows a room photo isn't a plain background, and never leaves the picture", () => {
    const p = picture(120, 90, (x, y) => [(x * 7) % 256, (y * 5) % 256, (x * y) % 256]);
    const cut = cutout(p);
    expect(cut.plain).toBe(false);
    for (const [x, y] of corners(p, cut)) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(120); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(90); }
  });

  it.each([
    ["Hannah Sofa", "faux leather over a wood frame with wood legs", true, "leather"],
    ["Portland Table", "solid oak veneer top", false, "wood"], ["Leather Sofa", "wood wood wood", true, "leather"],
    ["Lovett Desk", "a metal chrome base, metal legs and glass top", false, "metal"], ["Thing", "nice", false, undefined],
  ])("reads the material of %s", (name, about, soft, want) => expect(materialFrom(name, about, soft)).toBe(want));
});

describe("choosing photos", () => {
  const base = "https://shop.example.com/products/rug";
  it("finds the full size of a store's picture", () => {
    expect(fullSize("//shop.example.com/cdn/shop/files/A_1_360x.jpg?v=5&width=200", base)).toBe("https://shop.example.com/cdn/shop/files/A_1.jpg?v=5");
    expect(fullSize("/i/a.jpg", base)).toBe("https://shop.example.com/i/a.jpg");
    for (const bad of ["data:image/png;base64,x", "javascript:alert(1)", "http://["]) expect(fullSize(bad, base)).toBeNull();
  });
  it("keeps this product's pictures and drops logos and other products", () => {
    const link = (url: string, around = "", more: Partial<PhotoLink> = {}): PhotoLink => ({ url, alt: "", around, ...more });
    const got = pickPhotos([
      link("/f/MS0257_6.jpg", "", { main: true }), link("/f/logo.png", "product-gallery"), link("/f/MS0257_2.jpg", "swiper-slide product-gallery"),
      link("/f/MS0257_2.jpg", "product-gallery"), link("/f/OTHER.jpg", "related-products product-image"), link("/f/menu.jpg", "header nav"),
    ], base, "Mateos Shag Rug");
    expect(got.map((u) => u.split("/").pop())).toEqual(["MS0257_6.jpg", "MS0257_2.jpg"]);
  });
});

describe("downloading photos", () => {
  const reply = (type: string, size = 10) => async () => new Response(new Uint8Array(size), { headers: { "content-type": type } });
  it("accepts photos only, and only from public sites", async () => {
    expect(await fetchPhoto("https://cdn.example.com/a.jpg", reply("image/webp"))).toMatchObject({ ok: true, type: "image/webp" });
    for (const type of ["text/html", "image/svg+xml", "application/octet-stream"]) expect((await fetchPhoto("https://cdn.example.com/a", reply(type))).ok, type).toBe(false);
    for (const url of ["https://127.0.0.1/a.jpg", "https://localhost/a.jpg", "file:///a.jpg", 5]) expect(await fetchPhoto(url, reply("image/png"))).toMatchObject({ ok: false, status: 400 });
  });
  it("fails instead of cutting off a photo that is too large", async () => {
    const photo = await fetchPhoto("https://cdn.example.com/a.jpg", reply("image/jpeg", 10_000_001));
    if (!photo.ok) throw new Error("expected a photo");
    await expect(new Response(photo.body).arrayBuffer()).rejects.toThrow();
  });
});

describe("designs on pieces", () => {
  const design = { imageId: "1700000000000-0123abcd", use: "whole" as const };
  const rug = { type: "rug", label: "Rug", width: 60, depth: 96, x: 0, y: 0, layer: "floor" as const };
  it("adds, replaces, clears and saves a design", () => {
    let l = apply(blankLayout(), { op: "add", item: rug }).layout;
    l = apply(l, { op: "update", id: "rug-1", changes: { design, accent: "#112233" }, expected: { design: null } }).layout;
    expect(l.furniture[0].design).toEqual(design);
    expect(() => apply(l, { op: "update", id: "rug-1", changes: { color: "#000000" }, expected: { design: null } })).toThrow(/changed/);
    l = apply(l, { op: "update", id: "rug-1", changes: { design: null, accent: null }, expected: { design } }).layout;
    expect(Object.keys(l.furniture[0])).not.toContain("design");
    expect(apply(l, { op: "save-piece", piece: { type: "rug", label: "Rug", width: 60, depth: 96, layer: "floor", design } }).layout.library![0].design).toEqual(design);
  });
  it("never counts a used or recent design as unused", () => {
    const now = 1_700_000_000_000;
    const ids = [`${now - 9e7}-aaaaaaaa`, `${now - 9e7}-bbbbbbbb`, `${now - 1000}-cccccccc`];
    expect(unusedDesigns(ids, JSON.stringify({ library: [{ design: { imageId: ids[1] } }] }), now)).toEqual([ids[0]]);
  });
  it("refuses made-up designs", () => {
    for (const bad of [{ imageId: "../x", use: "whole" }, { ...design, use: "poster" }, { ...design, inches: 0 }]) expect(() => apply(blankLayout(), { op: "add", item: { ...rug, design: bad } })).toThrow();
  });
});
