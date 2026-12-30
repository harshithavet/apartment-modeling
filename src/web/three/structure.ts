import * as THREE from "three";
import { axis, wallCorners, type Pt } from "../../core/geometry.ts";
import type { Layout, Look, Wall } from "../../core/schema.ts";
import { DEFAULT_LOOK, openingHeights, wallBlocks } from "../../core/solid.ts";
import { footprint } from "../../core/spaces.ts";
import { block, CUT, inInches, solid } from "./build.ts";
import type { Palette } from "./materials.ts";

const CUT_COLOR = "#3b4560";

export type WallView = { full: THREE.Group; low: THREE.Group; middle: THREE.Vector2; normal: THREE.Vector2 };
export type Structure = { group: THREE.Group; walls: WallView[]; ceiling: THREE.Group; indoors(x: number, y: number): boolean };

function floorPlate(x0: number, z0: number, width: number, height: number, y: number, material: THREE.Material, up = true): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(width, height).rotateX(up ? -Math.PI / 2 : Math.PI / 2).translate(x0 + width / 2, y, z0 + height / 2);
  // One shared direction, so planks line up from room to room.
  const p = geometry.getAttribute("position");
  geometry.setAttribute("uv", new THREE.BufferAttribute(Float32Array.from({ length: p.count * 2 }, (_, k) => (k % 2 ? p.getX(k >> 1) : p.getZ(k >> 1))), 2));
  return solid(geometry, material);
}

export function buildStructure(l: Layout, paint: Palette): Structure {
  const look: Look = l.look ?? DEFAULT_LOOK;
  const H = look.ceiling;
  const group = new THREE.Group();
  const paper = paint("plain", look.wall);
  const trim = paint("painted", look.trim);
  const metal = paint("metal", look.metal ?? "#9a9ca0");
  const glass = paint("glass", "#cfe6ee");
  const cut = paint("plain", CUT_COLOR);

  const plates = footprint(l);
  const ceiling = new THREE.Group();
  for (const p of plates) {
    group.add(floorPlate(p.x, p.y, p.width, p.height, 0, paint(look.floor.kind, look.floor.color)));
    const above = block(p.x - 0.5, p.x + p.width + 0.5, H, H + 4, p.y - 0.5, p.y + p.height + 0.5, paint("plain", "#fbfaf7"));
    ceiling.add(above);
  }
  for (const a of look.areas) group.add(floorPlate(a.x, a.y, a.width, a.height, 0.08, paint(a.floor.kind, a.floor.color)));
  group.add(ceiling);

  const walls = l.walls.map((w) => buildWall(l, w));
  for (const w of walls) group.add(w.full, w.low);
  const indoors = (x: number, y: number) => plates.some((p) => x > p.x && x < p.x + p.width && y > p.y && y < p.y + p.height);
  return { group, walls, ceiling, indoors };

  function buildWall(l: Layout, w: Wall): WallView {
    const full = new THREE.Group();
    const low = new THREE.Group();
    const { length, at } = axis(w);
    const t = w.thickness / 2;
    // Built along x from the wall's start, then turned into place.
    const frames = [full, low];
    for (const f of frames) {
      f.position.set(w.from[0], 0, w.from[1]);
      f.rotation.y = -Math.atan2(w.to[1] - w.from[1], w.to[0] - w.from[0]);
    }
    const blocks = wallBlocks(l, w, H);
    const ends = wallCorners(l, w).map((c): [number, number] => {
      const start = Math.hypot(c[1][0] - w.from[0], c[1][1] - w.from[1]) < w.thickness;
      return start && c.length ? [-t, 0] : [length, length + t];
    });
    for (const [a, b] of ends) blocks.push({ start: a, end: b, bottom: 0, top: H });
    for (const b of blocks) {
      full.add(block(b.start, b.end, b.bottom, b.top, -t, t, paper));
      if (b.bottom < CUT) {
        const top = Math.min(CUT, b.top);
        low.add(block(b.start, b.end, 0, top, -t, t, paper));
        low.add(floorAt(b.start, b.end, top + 0.05, t, cut));
      }
      if (b.bottom === 0 && b.top > 8) for (const f of frames) f.add(block(b.start, b.end, 0, 4, -t - 0.5, t + 0.5, trim));
    }

    for (const o of l.openings.filter((o) => o.wallId === w.id)) {
      const { bottom, top } = openingHeights(o, H);
      const [a, b] = [o.offset, o.offset + o.width];
      if (o.type === "opening") continue;
      const c = 2.2; // width of the casing around it
      const deep = t + 0.7;
      if (o.type !== "window") full.add(block(a - c, a + 0.6, bottom, top + c, -deep, deep, trim), block(b - 0.6, b + c, bottom, top + c, -deep, deep, trim), block(a - c, b + c, top - 0.6, top + c, -deep, deep, trim));
      if (o.type === "window") {
        full.add(block(a - c, b + c, bottom - 1.2, bottom + 0.6, -deep - 0.8, deep + 0.8, trim));
        for (const g of [full, low]) if (g === full || bottom < CUT) {
          const reach = g === full ? top : Math.min(top, CUT);
          const panes = Math.max(1, Math.round(o.width / 36));
          for (let k = 0; k < panes; k++) {
            const [x0, x1] = [a + (o.width * k) / panes, a + (o.width * (k + 1)) / panes];
            g.add(noShadow(block(x0 + 1, x1 - 1, bottom, reach, -0.15, 0.15, glass)));
            if (k) g.add(block(x0 - 0.9, x0 + 0.9, bottom, reach, -0.8, 0.8, trim));
          }
        }
        // A white frame set in the opening, with a rail across it.
        const rail = bottom + (top - bottom) * 0.42;
        for (const [x0, x1, y0, y1] of [[a, a + 1.8, bottom, top], [b - 1.8, b, bottom, top], [a, b, top - 1.8, top], [a, b, bottom, bottom + 2.2], [a, b, rail - 1, rail + 1]]) full.add(block(x0, x1, y0, y1, -1, 1, trim));
        if (look.shade) full.add(block(a + 0.3, b - 0.3, top - 4.5, top - 0.1, -t + 0.4, t - 0.4, paint("painted", look.shade), 0.3));
        continue;
      }
      if (o.style === "sliding") {
        const mid = (a + b) / 2;
        for (const [x0, x1, z] of [[a + 0.5, mid + 1.5, -0.9], [mid - 1.5, b - 0.5, 0.9]]) {
          full.add(noShadow(block(x0, x1, 0.5, top - 0.6, z - 0.15, z + 0.15, glass)));
          for (const x of [x0, x1 - 1.8]) full.add(block(x, x + 1.8, 0.3, top - 0.6, z - 0.7, z + 0.7, trim));
          for (const y of [0.3, top - 2.6]) full.add(block(x0, x1, y, y + 2, z - 0.7, z + 0.7, trim));
        }
        continue;
      }
      if (o.style === "folding") {
        const leaves = Math.max(2, Math.round(o.width / 30) * 2);
        for (let k = 0; k < leaves; k++) {
          const x = a + 0.7 + ((o.width - 1.4) * k) / leaves;
          for (const f of frames) f.add(block(x + 0.1, x + (o.width - 1.4) / leaves - 0.1, 0.5, f === full ? top - 0.7 : CUT, -0.6, 0.6, trim, 0.2));
        }
        continue;
      }
      if (o.style === "barn") {
        // Hangs on a rail outside the wall, on the side it would otherwise swing to.
        const out = o.swing === "left" ? -1 : 1;
        const z = (from: number, to: number): [number, number] => (out > 0 ? [t + from, t + to] : [-t - to, -t - from]);
        for (const f of frames) f.add(block(a - 2, b + 2, 0.5, f === full ? top + 2 : CUT, ...z(1, 2.5), trim, 0.15));
        full.add(block(a - 4, b + o.width * 0.6, top + 4, top + 5.4, ...z(1.3, 1.8), metal));
        for (const x of [a + 3, b - 3]) full.add(block(x - 0.9, x + 0.9, top - 5, top + 7.5, ...z(1.8, 2.9), metal, 0.2));
        full.add(block(b - 3.4, b - 2.4, 32, 44, ...z(2.4, 4), metal, 0.3));
        continue;
      }
      // A hinged door stands open, as on the plan.
      const side = o.swing === "left" ? -1 : 1;
      const along = o.hinge === "end" ? -1 : 1;
      for (const f of frames) {
        const leaf = new THREE.Group();
        const high = f === full ? top - 0.8 : CUT;
        const reach = o.width - 1.4;
        leaf.add(block(0, reach, 0.5, high, -0.75, 0.75, trim, 0.2));
        if (f === full && top > 60) {
          for (const z of [-2.2, 2.2]) leaf.add(block(reach - 3, reach - 2, 34, 38, Math.min(0, z / 2), Math.max(0, z / 2), metal, 0.1), block(reach - 7, reach - 2, 36.6, 37.4, Math.min(z / 2, z), Math.max(z / 2, z), metal, 0.2));
          for (const y of [9, top / 2, top - 10]) leaf.add(block(-0.5, 0.6, y - 2, y + 2, -1, 1, metal));
        }
        leaf.position.set(along > 0 ? a + 0.7 : b - 0.7, 0, side * t);
        // Turned most of the way to a right angle from its closed position.
        leaf.rotation.y = along > 0 ? -side * 1.4 : Math.PI + side * 1.4;
        f.add(leaf);
      }
    }
    const [mx, mz]: Pt = at(length / 2);
    const [nx, nz] = [at(0, 1)[0] - w.from[0], at(0, 1)[1] - w.from[1]];
    low.visible = false;
    return { full, low, middle: new THREE.Vector2(mx, mz), normal: new THREE.Vector2(nx, nz) };
  }
}

const noShadow = (m: THREE.Mesh) => { m.castShadow = false; return m; };

function floorAt(x0: number, x1: number, y: number, t: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(inInches(new THREE.PlaneGeometry(x1 - x0, t * 2).rotateX(-Math.PI / 2)), material);
  mesh.position.set((x0 + x1) / 2, y, 0);
  return mesh;
}

