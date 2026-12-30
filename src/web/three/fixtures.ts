import * as THREE from "three";
import type { Item } from "../../core/schema.ts";
import { colorIn3D, heightOf, materialOf, type Fixture } from "../../core/solid.ts";
import { block, CUT, rod, solid } from "./build.ts";
import type { Palette, Surface } from "./materials.ts";

type Piece = Pick<Item, "type" | "label" | "layer" | "width" | "depth" | "shape" | "height" | "lift" | "material" | "color">;
/** Parts drawn only from some viewpoints: at eye level, from above, or whenever the viewer is on its front side. */
export type Seen = "inside" | "above" | "front";

const DOOR = 80;

/** Builds something that belongs to the apartment, centered on 0, 0 with its front toward +z. */
export function buildFixture(kind: Fixture, i: Piece, paint: Palette): THREE.Group {
  const out = new THREE.Group();
  const H = heightOf(i);
  const [w, d] = [i.width / 2, i.depth / 2];
  const own = materialOf(i);
  const main = paint((own === "wood" ? "grain" : own) as Surface, colorIn3D(i));
  const black = paint("painted", "#1c1c1e");
  const screen = paint("leather", "#131417"); // dark and slightly shiny, like oven glass
  const steel = paint("metal", "#c3c5c7");
  const white = paint("painted", "#f8f8f6");
  const stone = paint("stone", "#f4f3f0");
  const glow = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#fff3df", emissiveIntensity: 0.9 });
  const add = (...m: THREE.Object3D[]) => { out.add(...m); };
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m = main, round = 0) => add(block(x0, x1, y0, y1, z0, z1, m, round));
  const seen = (how: Seen, build: () => void) => {
    const from = out.children.length;
    build();
    for (const m of out.children.slice(from)) m.userData.seen = how;
  };
  /** A flat door or drawer front between two heights, with a small black pull near one corner or in the middle. */
  const front = (x0: number, x1: number, y0: number, y1: number, pull: "left" | "right" | "middle" | null, high = true, m = main) => {
    box(x0 + 0.08, x1 - 0.08, y0 + 0.08, y1 - 0.08, d - 1.1, d - 0.35, m, 0.08);
    if (!pull) return;
    const x = pull === "left" ? x0 + 1.8 : pull === "right" ? x1 - 1.8 : (x0 + x1) / 2;
    const y = high ? y1 - 1.6 : y0 + 1.6;
    if (pull === "middle") box(x - 2, x + 2, y - 0.2, y + 0.2, d - 0.4, d, black);
    else box(x - 0.2, x + 0.2, high ? y - 4 : y, high ? y : y + 4, d - 0.4, d, black);
  };
  const doors = (y0: number, y1: number, high: boolean) => {
    if (i.width < 24) front(-w, w, y0, y1, "right", high);
    else { front(-w, 0, y0, y1, "right", high); front(0, w, y0, y1, "left", high); }
  };
  const counter = (over = 0) => box(-w, w, H - 1.4, H, -d, d + over, stone, 0.12);
  /** An open bowl let into a counter that ends at `H`. */
  const bowl = (x: number, z: number, wide: number, deep: number, m: THREE.Material, tap: THREE.Material) => {
    box(x - wide / 2, x + wide / 2, H - 0.05, H + 0.12, z - deep / 2, z + deep / 2, m, 0.05);
    box(x - wide / 2 + 0.7, x + wide / 2 - 0.7, H + 0.05, H + 0.16, z - deep / 2 + 0.7, z + deep / 2 - 0.7, paint("metal", m === steel ? "#7d8083" : "#cfd0d0"));
    const back = Math.max(-d + 1, z - deep / 2 - 1.4);
    const tall = kind === "vanity" ? 6 : 14;
    add(rod(x, back, H, H + tall, 0.45, tap));
    box(x - 0.4, x + 0.4, H + tall - 0.8, H + tall, back, z, tap, 0.3);
    if (tall > 10) add(rod(x, z, H + tall - 5, H + tall - 0.4, 0.5, tap));
  };

  switch (kind) {
    case "base-cabinet":
      box(-w, w, 0, 4, -d, d - 3.5, black);
      box(-w, w, 4, H - 1.4, -d, d - 1);
      front(-w, w, H - 8, H - 1.6, "middle", false);
      doors(4, H - 8, true);
      counter();
      break;
    case "sink-cabinet":
      box(-w, w, 0, 4, -d, d - 3.5, black);
      box(-w, w, 4, H - 1.4, -d, d - 1);
      doors(4, H - 1.6, true);
      counter();
      bowl(0, 1, Math.min(27, i.width - 5), Math.min(16, i.depth - 8), steel, black);
      break;
    case "upper-cabinet":
      seen("front", () => {
        box(-w, w, 0, H, -d, d - 1);
        doors(0, H, false);
      });
      break;
    case "backsplash":
      seen("front", () => box(-w, w, 0, H, -d, d, paint("mosaic", colorIn3D(i))));
      break;
    case "island": {
      // The top reaches past the cabinet on the front, for stools.
      const over = Math.min(12, i.depth * 0.27);
      box(-w + 1, w - 1, 0, 4, -d + 3, d - over - 0.5);
      box(-w + 1, w - 1, 4, H - 1.5, -d + 1, d - over);
      box(-w, w, H - 1.5, H, -d, d, stone, 0.12);
      break;
    }
    case "range": {
      const top = Math.min(36, H - 6);
      box(-w + 0.2, w - 0.2, 1, top - 0.6, -d, d - 1.6, steel);
      box(-w, w, top - 0.6, top, -d, d - 1, screen, 0.2);
      for (const [x, z, r] of [[-w * 0.5, -d * 0.4, 3], [w * 0.5, -d * 0.4, 3.6], [-w * 0.5, d * 0.35, 4], [w * 0.5, d * 0.35, 3]]) add(rod(x, z, top, top + 0.04, r, paint("painted", "#3a3b3e")));
      box(-w, w, top, H, -d, -d + 3, steel, 0.3);
      box(-5, 5, top + 4, H - 2, -d + 2.9, -d + 3.1, screen);
      box(-w + 0.2, w - 0.2, top - 6, top - 0.7, d - 1.8, d - 0.9, steel, 0.2);
      for (let k = 0; k < 5; k++) box(-w * 0.72 + k * w * 0.36 - 0.8, -w * 0.72 + k * w * 0.36 + 0.8, top - 4.2, top - 2.6, d - 1, d - 0.1, black, 0.5);
      box(-w + 0.3, w - 0.3, 9, top - 6.3, d - 1.7, d - 0.9, screen, 0.2);
      box(-w + 1.5, w - 1.5, top - 8.4, top - 7.4, d - 0.9, d, steel, 0.4);
      box(-w + 0.3, w - 0.3, 1, 8.7, d - 1.7, d - 0.9, steel, 0.2);
      break;
    }
    case "microwave":
      seen("front", () => {
        box(-w, w, 0, H, -d, d - 1, steel, 0.2);
        box(-w + 0.2, w - 0.2, 0.3, H - 2, d - 1.1, d - 0.4, screen, 0.2);
        box(-w + 1, w - 1, H - 2.2, H - 1.2, d - 0.8, d, steel, 0.3);
      });
      break;
    case "dishwasher":
      box(-w, w, 0, 4, -d, d - 3.5, black);
      box(-w + 0.1, w - 0.1, 4, H - 1.4, -d, d - 1, steel);
      box(-w + 0.2, w - 0.2, 4.2, H - 1.6, d - 1.1, d - 0.4, steel, 0.2);
      box(-w + 3, w - 3, H - 5, H - 4.2, d - 0.5, d, black, 0.3);
      counter();
      break;
    case "fridge":
      box(-w, w, 0.8, H - 0.2, -d, d - 3, paint("painted", "#54565a"), 0.3);
      for (const [y0, y1] of [[1, H * 0.66], [H * 0.66 + 0.4, H]]) box(-w, w, y0, y1, d - 3, d - 1, steel, 0.5);
      box(-w + 1.2, -w + 2.2, H * 0.66 - 22, H * 0.66 - 1.5, d - 1.1, d, steel, 0.4);
      box(-w + 1.2, -w + 2.2, H * 0.66 + 2, H * 0.66 + 14, d - 1.1, d, steel, 0.4);
      break;
    case "vanity":
      box(-w + 0.4, w - 0.4, 0, 4, -d, d - 3, black);
      box(-w + 0.4, w - 0.4, 4, H - 1.2, -d, d - 1.2);
      doors(4, H - 1.4, true);
      box(-w, w, H - 1.2, H, -d, d, stone, 0.12);
      bowl(0, 0.8, Math.min(17, i.width - 5), Math.min(12, i.depth - 6), white, black);
      seen("front", () => {
        box(-w + 1, w - 1, 41, 73, -d, -d + 0.8, black);
        box(-w + 1.5, w - 1.5, 41.5, 72.5, -d + 0.7, -d + 0.95, paint("metal", "#dfe7ea"));
      });
      break;
    case "toilet": {
      box(-w * 0.95, w * 0.95, 14, H - 1.2, -d, -d + 7.5, main, 1);
      box(-w, w, H - 1.2, H, -d, -d + 8, main, 0.4);
      const bowl = solid(new THREE.CylinderGeometry(1, 0.62, 14.5, 32), main);
      const long = (i.depth - 7) / 2;
      bowl.scale.set(w * 0.88, 1, long);
      bowl.position.set(0, 7.25, d - long);
      const lid = solid(new THREE.CylinderGeometry(1, 1, 1.6, 32), main);
      lid.scale.set(w * 0.92, 1, long);
      lid.position.set(0, 15.3, d - long);
      box(-w * 0.55, w * 0.55, 0, 14.4, -d + 2, d - long, main, 1);
      add(bowl, lid);
      break;
    }
    case "tub": {
      const rim = 2.6;
      box(-w, w, 0, 5, -d, d);
      box(-w, w, 4, H, -d, -d + rim, main, 0.8);
      box(-w, w, 4, H, d - rim, d, main, 0.8);
      box(-w, -w + rim, 4, H, -d, d, main, 0.8);
      box(w - rim, w, 4, H, -d, d, main, 0.8);
      add(rod(w - 10, 0, 5, 5.15, 1.4, steel));
      seen("inside", () => { box(w - 3, w, 78, 79, -0.5, 0.5, black, 0.3); box(w - 5.5, w - 0.5, 76.5, 77.5, -2.5, 2.5, black, 0.4); });
      break;
    }
    case "shower":
      box(-w, w, 0, 3, -d, d, white, 0.4);
      add(rod(0, 0, 3, 3.1, 1.8, steel));
      box(-w, 0.5, 3, H, d - 0.8, d - 0.4, paint("glass", "#dfeceb"));
      box(-0.5, w, 3, H, d - 0.4, d, paint("glass", "#dfeceb"));
      box(-w, w, H - 1.4, H, d - 0.9, d, black);
      box(1.2, 1.9, 34, 52, d - 0.4, d, black);
      box(-w, -w + 4, 74, 75, -0.5, 0.5, black, 0.3);
      box(-w + 2, -w + 9, 73, 74, -3.5, 3.5, black, 0.4);
      break;
    case "washer-dryer":
      for (const y of [0, H / 2]) {
        box(-w, w, y + 0.3, y + H / 2 - 0.1, -d, d - 1, main, 0.7);
        const r = Math.min(w, H / 4) * 0.62;
        for (const [radius, deep, m] of [[r, 0.7, steel], [r * 0.8, 0.95, screen]] as const) {
          const door = solid(new THREE.CylinderGeometry(radius, radius, deep, 36).rotateX(Math.PI / 2), m);
          door.position.set(0, y + H * 0.22, d - 1 + deep / 2);
          add(door);
        }
        box(-w + 1.5, w - 1.5, y + H / 2 - 5, y + H / 2 - 1.5, d - 1.1, d - 0.7, paint("painted", "#d7d8d8"), 0.2);
      }
      break;
    case "water-heater": {
      const r = Math.min(w, d);
      add(rod(0, 0, 2, H - 4, r, main), rod(0, 0, 0, 2, r * 0.9, black), rod(r * 0.5, 0, H - 4, H, 0.6, steel), rod(-r * 0.5, 0, H - 4, H, 0.6, steel));
      break;
    }
    case "air-handler":
      box(-w, w, 0, H * 0.75, -d, d, main, 0.3);
      box(-w * 0.8, w * 0.8, H * 0.75, H, -d * 0.8, d * 0.8, steel);
      break;
    case "folding-door": {
      const top = Math.min(DOOR, H);
      const leaf = i.width / 4;
      const turn = Math.asin(Math.min(0.85, Math.max(0.05, (i.depth - 1.8) / leaf)));
      const reach = leaf * Math.cos(turn);
      // Cut down like the walls when seen from above.
      for (const how of ["inside", "above"] as const) for (const side of [-1, 1]) for (const k of [0, 1]) {
        const g = new THREE.Group();
        g.userData.seen = how;
        g.add(block(-leaf / 2, leaf / 2, 0.6, how === "inside" ? top - 0.6 : CUT, -0.6, 0.6, main, 0.15));
        if (k && how === "inside") g.add(block(side * (leaf / 2 - 2) - 0.6, side * (leaf / 2 - 2) + 0.6, 35.4, 36.6, 0.5, 1.4, white, 0.4));
        g.position.set(side * (w - reach * (k + 0.5)), 0, -d + 0.9 + (leaf * Math.sin(turn)) / 2);
        // The pair folds outward, meeting in a point halfway along.
        g.rotation.y = side * turn * (k ? -1 : 1);
        out.add(g);
      }
      if (H > top) seen("inside", () => box(-w - 0.5, w + 0.5, top, H, -d, -d + 4.8, main));
      break;
    }
    case "closet-shelf":
      seen("inside", () => {
        box(-w, w, H - 0.8, H, -d, d, main);
        for (const x of [-w, w - 0.75]) box(x, x + 0.75, 0, H - 0.8, -d, d, main);
        const bar = solid(new THREE.CylinderGeometry(0.6, 0.6, i.width, 14).rotateZ(Math.PI / 2), steel);
        bar.position.set(0, H - 4, d * 0.4);
        add(bar);
      });
      break;
    case "pendant":
      seen("inside", () => {
        const r = Math.min(d, 4);
        add(rod(0, 0, r * 2 + 0.6, H - 1, 0.35, main), rod(0, 0, H - 1, H, 2.6, main));
        box(-w, w, r * 2 + 0.2, r * 2 + 1, -0.4, 0.4);
        for (let k = 0; k < 4; k++) {
          const globe = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), glow);
          globe.position.set(-w + r + ((i.width - r * 2) * k) / 3, r, 0);
          add(globe);
        }
      });
      break;
    case "fan":
      seen("inside", () => {
        const r = Math.min(w, d);
        add(rod(0, 0, 5, H, 0.7, main), rod(0, 0, H - 2, H, 3, main), rod(0, 0, 2.2, 6, 4.4, main));
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(4, 3.6, 2.2, 28), glow);
        lamp.position.y = 1.1;
        add(lamp);
        for (let k = 0; k < 3; k++) {
          const g = new THREE.Group();
          g.add(block(3.5, r - 0.5, 4, 4.5, -2.6, 2.6, main, 0.2));
          g.rotation.y = (k * Math.PI * 2) / 3 + 0.3;
          out.add(g);
        }
      });
      break;
    case "deck":
      for (let z = -d; z < d - 0.5; z += 5.5) box(-w, w, 0, H, z + 0.12, Math.min(d, z + 5.38), main);
      break;
    case "railing": {
      box(-w, w, H - 1.6, H, -d, d, main, 0.2);
      box(-w, w, 3, 4.2, -d * 0.6, d * 0.6);
      const count = Math.max(1, Math.round(i.width / 4.5));
      for (let k = 1; k < count; k++) add(rod(-w + (i.width * k) / count, 0, 4, H - 1.5, 0.3, main));
      for (const x of [-w, w - 2]) box(x, x + 2, 0, H, -d, d, main);
      break;
    }
  }
  return out;
}
