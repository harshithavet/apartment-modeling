import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it } from "vitest";
import { bounds, doorSwing, roomOf, warnings } from "../src/core/geometry.ts";
import { Layout, type Item } from "../src/core/schema.ts";
import { blankLayout, commit, ConflictError, load } from "../src/core/store.ts";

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

describe("store", () => {
  let file: string;
  beforeEach(async () => {
    file = join(await mkdtemp(join(tmpdir(), "plan-")), "apartment.json");
    await writeFile(file, JSON.stringify(blankLayout()));
  });
  const { id: _, ...fresh } = item();

  it("adds, moves, updates and removes, bumping the revision", async () => {
    expect((await commit(file, { op: "add", item: fresh })).item.id).toBe("box-1");
    expect((await commit(file, { op: "add", item: fresh })).item.id).toBe("box-2");
    await commit(file, { op: "move", id: "box-1", x: 10, rotation: -90 });
    await commit(file, { op: "update", id: "box-1", changes: { color: "#ff0000" } });
    await commit(file, { op: "remove", id: "box-2" });
    const l = await load(file);
    expect(l.revision).toBe(5);
    expect(l.furniture).toEqual([item({ x: 10, rotation: 270, color: "#ff0000" })]);
  });
  it("rejects stale and invalid edits without touching the file", async () => {
    await commit(file, { op: "add", item: fresh });
    const before = await readFile(file, "utf8");
    await expect(commit(file, { op: "move", id: "box-1", x: 1, expected: { x: 49 } })).rejects.toThrow(ConflictError);
    await expect(commit(file, { op: "update", id: "box-1", changes: { width: -5 } })).rejects.toThrow();
    await expect(commit(file, { op: "add", item: { ...fresh, id: "box-1" } })).rejects.toThrow(/duplicate/);
    expect(await readFile(file, "utf8")).toBe(before);
    expect(await readdir(join(file, ".."))).toEqual(["apartment.json"]);
  });
  it("loses no edits when two processes write at once", async () => {
    const script = `import { commit } from ${JSON.stringify(new URL("../src/core/store.ts", import.meta.url).href)};
      for (let i = 0; i < 25; i++) await commit(process.env.F, { op: "add", item: ${JSON.stringify(fresh)} });`;
    const run = () => promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { env: { ...process.env, F: file } });
    await Promise.all([run(), run()]);
    const l = await load(file);
    expect(l.furniture).toHaveLength(50);
    expect(l.revision).toBe(50);
  }, 30_000);
});
