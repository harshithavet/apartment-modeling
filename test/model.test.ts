import { describe, expect, it } from "vitest";
import { isModel, modelLink, modelTurn } from "../src/core/model.ts";
import { apply, blankLayout } from "../src/core/operations.ts";
import { fetchModel } from "../src/worker/product.ts";

describe("3D model files", () => {
  const page = "https://store.example/products/chair";
  it("finds a model link however the page writes it", () => {
    const want = "https://cdn.example.com/3d/chair.glb";
    for (const html of [
      '<model-viewer src="//cdn.example.com/3d/chair.glb">', '{"url":"https:\\/\\/cdn.example.com\\/3d\\/chair.glb"}',
      "<a href='http://cdn.example.com/3d/chair.glb'>", '"https:\\u002F\\u002Fcdn.example.com\\u002F3d\\u002Fchair.glb"',
    ]) expect(modelLink(html, page), html).toBe(want);
    expect(modelLink('<source src="/m/a.glb?v=1&amp;x=2">', page)).toBe("https://store.example/m/a.glb?v=1&x=2");
    for (const html of ["", "our chair.glb file", '<img src="/a.jpg">', '"/a.glbx"']) expect(modelLink(html, page), html).toBeNull();
  });
  it("stays quick on a large page", () => {
    const start = performance.now();
    modelLink('"//'.repeat(200_000) + " /".repeat(500_000), page);
    expect(performance.now() - start).toBeLessThan(1500);
  });
  it("checks the file's first bytes", () => {
    const head = [0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0];
    expect(isModel(new Uint8Array([...head, ...Array(20).fill(0)]))).toBe(true);
    expect(isModel(new Uint8Array(head))).toBe(false);
    expect(isModel(new TextEncoder().encode("<!doctype html><html></html>"))).toBe(false);
  });
  it("turns a model only when that clearly fits better", () => {
    expect(modelTurn({ width: 35, depth: 84 }, { width: 84, depth: 35 })).toBe(90);
    expect(modelTurn({ width: 84, depth: 35 }, { width: 80, depth: 36 })).toBe(0);
    expect(modelTurn({ width: 30, depth: 31 }, { width: 31, depth: 30 })).toBe(0);
  });
  it("downloads models from public addresses only", async () => {
    const get = (type: string) => async () => new Response("x", { headers: { "content-type": type } });
    expect((await fetchModel("https://a.example/b.glb", get("model/gltf-binary"))).ok).toBe(true);
    expect((await fetchModel("https://a.example/b.glb", get("application/octet-stream"))).ok).toBe(true);
    expect((await fetchModel("https://a.example/b.glb", get("text/html"))).ok).toBe(false);
    expect(await fetchModel("http://localhost/b.glb", get("model/gltf-binary"))).toMatchObject({ status: 400 });
  });
  it("saves, changes and clears a piece's model", () => {
    const model = { id: "1700000000000-0a1b2c3d", turn: 90 };
    let l = apply(blankLayout(), { op: "add", item: { type: "chair", label: "Chair", width: 24, depth: 24, x: 0, y: 0, model } }).layout;
    expect(l.furniture[0].model).toEqual(model);
    expect(() => apply(l, { op: "update", id: "chair-1", changes: { model: { id: "../x" } } })).toThrow();
    expect(() => apply(l, { op: "update", id: "chair-1", changes: { model: { ...model, turn: 45 } } })).toThrow();
    l = apply(l, { op: "update", id: "chair-1", changes: { model: null } }).layout;
    expect(l.furniture[0]).not.toHaveProperty("model");
  });
});
