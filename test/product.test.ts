import { describe, expect, it } from "vitest";
import { findSizes, presetFor, readStructured } from "../src/core/product.ts";
import { fetchPage, publicUrl } from "../src/worker/product.ts";

const best = (text: string) => {
  const s = findSizes(text)[0];
  return s && [s.width, s.depth, s.height];
};

describe("finding sizes", () => {
  it.each<[string, string, (number | undefined)[]]>([
    ["Ashley header", 'Dimensions\n96" W X 40" D X 37" H\nSeat Depth: 25"\nArm Height: 26"', [96, 40, 37]],
    ["Ashley list", 'Width: 87"\nHeight: 38"\nDepth: 38"\nMinimum width of doorway for delivery: 32"', [87, 38, 38]],
    ["Ashley length order", '96.46" L x 25.2" H x 35.83" D', [96.46, 35.83, 25.2]],
    ["Steinhafels", 'Dimensions 94.0"W × 45.0"D × 41.0"H\nSeat Height (in) 21.0"\nSeat Depth (in) 27.0"', [94, 45, 41]],
    ["seat listed first", 'Seat Dimensions\n70"W x 22"D x 20"H\nOverall Dimensions\n84"W x 38"D x 36"H', [84, 38, 36]],
    ["seat rows first", 'Seat width: 70"\nSeat depth: 22"\nWidth: 84"\nDepth: 38"', [84, 38, undefined]],
    ["box listed first", 'Package dimensions: 90"W x 42"D x 30"H\nProduct dimensions: 84"W x 38"D x 36"H', [84, 38, 36]],
    ["label before", "W 84 x D 38 x H 36 in", [84, 38, 36]],
    ["label in its own cell", "Width\n60 in\nDepth\n18 1/2 in\nHeight\n30 in", [60, 18.5, 30]],
    ["curly quotes", "84”W x 38½”D x 36”H", [84, 38.5, 36]],
    ["centimeters", "Width: 213.36 cm, Depth: 96.52 cm", [84, 38, undefined]],
    ["both units", '84" (213 cm) W x 38" (97 cm) D', [84, 38, undefined]],
    ["words", "84 inches wide x 38 inches deep x 36 inches high", [84, 38, 36]],
    ["round table", 'Diameter: 48"\nHeight: 30"', [48, 48, 30]],
    ["rug in feet", "5'3\" x 7'6\"", [63, 90, undefined]],
    ["stated order", "Dimensions (H x W x D): 30 x 60 x 18 in", [60, 18, 30]],
    ["no labels", "Measures 84 x 38 x 36 inches", [84, 38, 36]],
  ])("%s", (_, text, want) => expect(best(text)).toEqual(want));

  it.each([
    ["only seat sizes", 'Seat width: 70"\nSeat depth: 22"'],
    ["prices and photos", "Save 20% on 3 x 2 bundles. $899.99. Image 800 x 600"],
    ["one side only", 'Width: 84"'],
  ])("finds nothing in %s", (_, text) => expect(findSizes(text)).toEqual([]));

  it("offers every size on the page", () => {
    expect(findSizes('Twin: 41"W x 80"D x 48"H\nQueen: 62"W x 85"D x 48"H').map((s) => s.width)).toEqual([41, 62]);
  });

  it("stays quick on large pages", () => {
    const page = "Lorem 12 ipsum 3.5 dolor $499.00 width x 20 items\n".repeat(20_000) + 'Overall: 84"W x 38"D x 36"H';
    const start = performance.now();
    findSizes(page);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("reads structured product data", () => {
    const r = readStructured({ "@graph": [{ "@type": "Product", name: "Desk", width: { value: 140, unitCode: "CMT" }, depth: { value: 70, unitCode: "CMT" } }] });
    expect(r.name).toBe("Desk");
    expect(r.sizes[0]).toMatchObject({ width: 55.12, depth: 27.56 });
  });

  it("matches names to presets", () => {
    expect(["Maggie Sofa", "Sofa Table Rug", "Zero Wall Recliner", "Lamp"].map((n) => presetFor(n)?.type)).toEqual(["sofa", "rug", "armchair", undefined]);
  });
});

describe("opening links", () => {
  it("accepts only public web addresses", () => {
    expect(publicUrl("http://www.ashleyfurniture.com/p/x/1.html")?.href).toBe("https://www.ashleyfurniture.com/p/x/1.html");
    for (const bad of ["ftp://a.com", "https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://localhost/", "https://db.internal/", "https://a.com:8080/", "https://u:p@a.com/", "nope", 7]) {
      expect(publicUrl(bad), String(bad)).toBeNull();
    }
  });
  const html = (body: string) => new Response(body, { headers: { "content-type": "text/html" } });
  it("follows redirects but checks each one", async () => {
    const good = await fetchPage("https://a.com/x", async (u) => (u.endsWith("/x") ? new Response(null, { status: 302, headers: { location: "/y" } }) : html("sofa")));
    expect(good.ok && (await new Response(good.body).text())).toBe("sofa");
    const bad = await fetchPage("https://a.com/x", async () => new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } }));
    expect(bad).toMatchObject({ ok: false, status: 502 });
  });
  it("explains refusals", async () => {
    const blocked = await fetchPage("https://a.com", async () => new Response("no", { status: 403 }));
    expect(blocked).toMatchObject({ ok: false, error: expect.stringContaining("403") });
    const pdf = await fetchPage("https://a.com", async () => new Response("x", { headers: { "content-type": "application/pdf" } }));
    expect(pdf).toMatchObject({ ok: false, error: "That link isn't a web page." });
    const down = await fetchPage("https://a.com", async () => { throw new Error("x"); });
    expect(down.ok).toBe(false);
  });
});
