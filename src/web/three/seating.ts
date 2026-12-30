import * as THREE from "three";
import type { Pt } from "../../core/geometry.ts";
import { localOutline, localParts } from "../../core/shape.ts";
import type { StyleOf } from "../../core/style.ts";
import { curve, panel, slab, solid, tufted, type Spot } from "./build.ts";
import { inset, rounded, scaled, split, type Kit } from "./kit.ts";

type Seat = StyleOf<"seat">;
const smooth = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };

/** Follows the sides and back of a rounded outline, leaving the front open. */
function wrapPath(k: Kit, height: (front: number) => number): Spot[] {
  const { w, d, i } = k;
  let points: Pt[];
  if (i.shape?.kind === "round") points = Array.from({ length: 49 }, (_, n): Pt => { const a = Math.PI * (0.78 + (n / 48) * 1.44); return [w * Math.cos(a), d * Math.sin(a)]; });
  else {
    const arc = localOutline({ width: i.width, depth: i.depth, shape: { kind: "barrel" } }).slice(0, 33);
    const side = Array.from({ length: 8 }, (_, n) => n / 8);
    points = [...side.map((t): Pt => [-w, d + (arc[0][1] - d) * t]), ...arc, ...side.map((t): Pt => [w, d + (arc[0][1] - d) * t]).reverse()];
  }
  return points.map(([x, z], n) => {
    const [a, b] = [points[Math.max(0, n - 1)], points[Math.min(points.length - 1, n + 1)]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { x, z, nx: -(b[1] - a[1]) / long, nz: (b[0] - a[0]) / long, top: height((z + d) / (2 * d)) };
  });
}

/** The part of an arc across the back, `reach` of the way to the sides. */
function backArc(k: Kit, reach: number, top: (t: number) => number, w = k.w, deep = Math.min(k.d * 0.9, k.w)): Spot[] {
  return Array.from({ length: 25 }, (_, n) => {
    const t = (n / 24) * 2 - 1;
    const a = t * (Math.PI / 2) * reach;
    const [x, z] = [w * Math.sin(a), -k.d + deep - deep * Math.cos(a)];
    const [nx, nz] = [-Math.sin(a) * deep, Math.cos(a) * w];
    const long = Math.hypot(nx, nz) || 1;
    return { x, z, nx: nx / long, nz: nz / long, top: top(Math.abs(t)) };
  });
}

function legSpots(k: Kit, by: number): Pt[] {
  const out: Pt[] = [];
  if (k.i.shape?.kind === "barrel") return [[-0.62 * k.w, -0.66 * k.d], [0.62 * k.w, -0.66 * k.d], [k.w - by - 0.8, k.d - by - 0.8], [-k.w + by + 0.8, k.d - by - 0.8]];
  if (k.i.shape?.kind === "round") return ([[-0.62, -0.62], [0.62, -0.62], [0.62, 0.62], [-0.62, 0.62]] as Pt[]).map(([x, z]) => [x * k.w, z * k.d]);
  for (const p of localParts(k.i)) for (const q of inset(p, by)) if (!out.some((s) => Math.hypot(s[0] - q[0], s[1] - q[1]) < 10)) out.push(q);
  return out;
}

/** What the seat stands on, up to `top`. */
function stand(k: Kit, s: Seat, top: number) {
  const { w, d, trim } = k;
  const r = Math.min(w, d);
  const steel = k.paint("metal", "#8f9296");
  if (s.base === "straight") for (const [x, z] of legSpots(k, 1.7)) k.box(x - 0.8, x + 0.8, 0, top, z - 0.8, z + 0.8, trim, 0.2);
  if (s.base === "tapered") for (const [x, z] of legSpots(k, 2.6)) {
    const out = Math.min(1.6, top * 0.12);
    k.bar([x + Math.sign(x) * out, 0, z + Math.sign(z) * out], [x, top, z], 0.5, trim, 1);
  }
  if (s.base === "sled") for (const x of [-w + 1.1, w - 1.1]) {
    k.box(x - 0.5, x + 0.5, 0, 1, -d + 0.8, d - 0.8, trim, 0.2);
    for (const z of [-d + 1.4, d - 1.4]) k.box(x - 0.5, x + 0.5, 0.2, top, z - 0.5, z + 0.5, trim, 0.2);
    k.box(-w + 1, w - 1, top - 1, top - 0.1, (x < 0 ? -d + 2 : d - 3) - 0.1, (x < 0 ? -d + 3 : d - 2) - 0.1, trim, 0.2);
  }
  if (s.base === "plinth") k.add(slab(scaled(k.outline, 0.8), 0, 0.8, k.paint("painted", "#1f1f20")), slab(scaled(k.outline, 0.975), 0.7, top + 0.1, trim, 0.3));
  if (s.base === "disc") {
    k.post(0, 0, 0, 0.7, r * 0.72, trim, r * 0.74);
    k.post(0, 0, 0.5, top, Math.max(1, r * 0.09), trim);
  }
  if (s.base === "wheels" && s.body === "full") for (const [x, z] of legSpots(k, 3)) {
    const wheel = solid(new THREE.SphereGeometry(1.3, 14, 10), k.paint("painted", "#232325"));
    wheel.position.set(x, 1.3, z);
    k.add(wheel);
    k.post(x, z, 1.8, top, 0.5, steel);
  } else if (s.base === "wheels" || s.base === "star") {
    const wheels = s.base === "wheels";
    const n = wheels ? 5 : 4;
    const reach = r * (wheels ? 0.93 : 0.9);
    const low = wheels ? 3 : 1.4;
    k.post(0, 0, low, top, 1, wheels ? steel : trim);
    k.post(0, 0, low, Math.min(top, low + (top - low) * 0.55), 1.5, trim);
    k.post(0, 0, top - 1.2, top, 3.2, k.paint("painted", "#2a2a2c"));
    for (let a = 0; a < n; a++) {
      const turn = (a / n) * Math.PI * 2 + (wheels ? Math.PI / 2 : Math.PI / 4);
      const [x, z] = [Math.cos(turn) * (reach - 1.2), Math.sin(turn) * (reach - 1.2)];
      k.bar([0, low + 1.4, 0], [x, wheels ? 2.6 : 0.5, z], 1, trim, 0.55);
      if (!wheels) continue;
      for (const side of [-0.55, 0.55]) {
        const wheel = solid(new THREE.CylinderGeometry(1.15, 1.15, 0.7, 18).rotateZ(Math.PI / 2).rotateY(-turn + Math.PI / 2), k.paint("painted", "#232325"));
        wheel.position.set(x - Math.sin(turn) * side, 1.15, z + Math.cos(turn) * side);
        k.add(wheel);
      }
    }
  }
}

/** One arm between two sides. `out` is -1 for the left arm and 1 for the right. */
function arm(k: Kit, s: Seat, x0: number, x1: number, out: number, bottom: number, top: number, z0: number, z1: number, high: number) {
  const { main } = k;
  const mid = (x0 + x1) / 2;
  const wide = x1 - x0;
  if (s.arms === "square") k.box(x0, x1, bottom, top, z0, z1, main, Math.min(1.6, wide * 0.3));
  if (s.arms === "rolled") {
    const r = wide * 0.5;
    k.box(mid - wide * 0.34, mid + wide * 0.34, bottom, top - r, z0, z1 - 0.8, main, 0.8);
    const roll = solid(new THREE.CylinderGeometry(r, r, z1 - z0, 28).rotateX(Math.PI / 2), main);
    roll.position.set(mid, top - r, (z0 + z1) / 2);
    const cap = solid(new THREE.CylinderGeometry(r * 0.55, r * 0.55, 0.5, 24).rotateX(Math.PI / 2), k.dark);
    cap.position.set(mid, top - r, z1 + 0.05);
    k.add(roll, cap);
  }
  if (s.arms === "slope") {
    const curveTop = Array.from({ length: 13 }, (_, n): Pt => [z0 + ((z1 - z0) * n) / 12, top - 1 + (Math.max(top, high * 0.9) - top + 1) * (1 - smooth((n / 12) * 1.5))]);
    k.add(panel("x", [[z0, bottom], ...curveTop, [z1, bottom]], x0, x1, main, Math.min(1.4, wide * 0.3)));
  }
  if (s.arms === "flared") {
    const lean = wide * 0.35 * out;
    const [a, b] = out < 0 ? [x0 - lean, x1] : [x0, x1 - lean];
    k.add(panel("z", [[a, bottom], [b, bottom], [b + lean, top], [a + lean, top]], z0, z1, main, Math.min(1.2, wide * 0.25)));
  }
  if (s.arms === "thin") {
    const side = mid;
    k.box(side - 0.75, side + 0.75, top - 1.1, top, z0 + 0.6, z1 - 0.6, k.trim, 0.4);
    for (const z of [z0 + 2, z1 - 2]) k.box(side - 0.5, side + 0.5, bottom, top - 0.9, z - 0.5, z + 0.5, k.trim, 0.2);
  }
}

/** Finishes the front of an upright padded back. */
function backFace(k: Kit, s: Seat, x0: number, x1: number, y0: number, y1: number, z: number) {
  if (s.surface === "buttons") k.add(...tufted(x0, x1, y0, y1, z, k.main, k.dark));
  if (s.surface === "channels") for (const [a, b] of split(x0, x1, 4.5)) k.box(a + 0.06, b - 0.06, y0, y1, z - 1.4, z + 1.3, k.soft, 1.2);
}

function upholstered(k: Kit, s: Seat) {
  const { w, d, H, i, main, soft } = k;
  const foot = Math.min({ straight: 4.5, tapered: 5.5, wheels: 3, star: 5, disc: 2.6, sled: 4.5, plinth: 3.4, skirt: 0.3 }[s.base], H * 0.22);
  stand(k, s, foot + 0.3);
  if (s.back === "none") {
    const round = i.shape?.kind === "round" || i.shape?.kind === "barrel";
    const plan = round || (i.shape && i.shape.kind !== "rect") ? k.outline : rounded(w, d, 2);
    k.add(slab(scaled(plan, 0.985), foot, H - Math.min(4.5, H * 0.3), main, 0.6), slab(plan, H - Math.min(4.6, H * 0.31), H, soft, 1.7));
    if (s.surface === "buttons") for (const [a, b] of split(-w, w, 9)) for (const [c, e] of split(-d, d, 9)) {
      const button = solid(new THREE.SphereGeometry(0.55, 10, 8).scale(1, 0.4, 1), k.dark);
      button.position.set((a + b) / 2, H, (c + e) / 2);
      k.add(button);
    }
    return;
  }
  const seat = Math.min(18, H * 0.56);
  if (s.back === "wrap") {
    const thick = Math.min(5.5, w * 0.24, d * 0.3);
    const front = Math.min(H, s.arms === "slope" ? Math.max(seat + 4, H * 0.7) : H - 0.6);
    const path = wrapPath(k, (t) => front + (H - front) * (1 - smooth((t - 0.15) / 0.65)));
    const inner = localOutline({ width: i.width - thick * 2 + 0.6, depth: i.depth - thick + 0.3, shape: i.shape?.kind === "round" ? { kind: "round" } : { kind: "barrel" } }).map(([x, z]): Pt => [x, z + thick / 2 - 0.2]);
    k.add(curve(path, foot, thick, main, 1.7), slab(inner, foot, seat - 5, main, 0.5), slab(inner, seat - 5.1, seat + 1, soft, 1.9));
    const ribs = s.surface === "channels" || s.surface === "buttons";
    if (ribs) for (let n = 3, last: Spot | null = null; n < path.length - 3; n++) {
      const p: Spot = path[n];
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 3.4) continue;
      last = p;
      const [x, z] = [p.x + p.nx * thick, p.z + p.nz * thick];
      if (s.surface === "channels") k.post(x, z, seat, p.top - 1.6, 1.5, soft);
      else for (let y = seat + 5; y < p.top - 3; y += 6) {
        const button = solid(new THREE.SphereGeometry(0.45, 10, 8), k.dark);
        button.position.set(x, y, z);
        k.add(button);
      }
    }
    return;
  }

  // Straight pieces and sectionals.
  const part = i.shape?.kind === "sectional" ? i.shape : undefined;
  const B = part?.back ?? i.depth;
  const front = -d + B;
  const armTop = Math.min(25, Math.max(seat + 4, H * 0.74));
  const wide = { none: 0, square: 5.5, rolled: 8, slope: 5, flared: 6.5, thin: 2 }[s.arms];
  const A = Math.min(wide, i.width * 0.17);
  const back = Math.min(9, B * 0.24);
  const loose = s.surface === "cushions";
  const plan = part || (i.shape && i.shape.kind !== "rect") ? k.outline : null;
  if (i.shape?.kind === "corner") {
    k.add(slab(k.outline, foot, seat - 5, main, 0.6), slab(k.outline, seat - 5.1, seat, soft, 1.8), slab([[-w, -d], [w, -d], [w, -d + back], [-w + back, -d + back], [-w + back, d], [-w, d]], foot, H, main, 1.6));
    return;
  }
  if (plan) k.add(slab(plan, foot, seat - 4.6, main, 0.6));
  else {
    const lean = s.arms === "flared" ? A * 0.35 : 0;
    k.box(-w + lean, w - lean, foot, seat - 4.6, -d, front - 0.4, main, 0.7);
  }
  /** A length of back facing the front, or facing inward along a side. */
  const backrest = (x0: number, x1: number) => {
    const high = loose ? H - 2.5 : H;
    if (s.back === "curved") {
      const arch = Array.from({ length: 21 }, (_, n): Pt => [x0 + ((x1 - x0) * n) / 20, high - 3.5 * ((n / 10 - 1) ** 2)]);
      k.add(panel("z", [[x0, foot], ...arch, [x1, foot]], -d, -d + back, main, 1.6));
    } else k.box(x0, x1, foot, high, -d, -d + back, main, 2);
  };
  backrest(-w + (s.arms === "flared" ? A * 0.35 : 0), w - (s.arms === "flared" ? A * 0.35 : 0));

  const sides = (["left", "right"] as const).map((side) => {
    const p = part?.[side];
    const out = side === "left" ? -1 : 1;
    const x = (a: number, b: number): [number, number] => (out < 0 ? [-w + a, -w + b] : [w - b, w - a]);
    if (!p) {
      if (A) arm(k, s, ...x(0, A), out, s.arms === "thin" ? foot : foot + 0.2, armTop, -d + (s.arms === "slope" ? 0.6 : 0.2), front, H);
      return A;
    }
    const end = -d + (p.length ?? i.depth);
    const edge = A || 1;
    if (p.width >= B - 1 && end - front > 24) {
      // A deep side part is a turned sofa with its own back.
      k.box(...x(0, back), foot, loose ? H - 2.5 : H, -d, end, main, 2);
      if (A) k.box(...x(0, p.width), foot, armTop, end - A, end, main, 1.6);
      for (const [a, b] of split(-d + back, end - A, 27)) {
        k.box(...x(back + 0.2, p.width), seat - 5, seat + 1, a + 0.15, b - 0.15, soft, 1.8);
        if (loose && a > front - 12) k.box(...x(back - 1, back + 5.5), seat + 0.5, H, a + 0.4, b - 0.4, soft, 2.4);
      }
    } else {
      if (A) arm(k, s, ...x(0, A), out, foot + 0.2, armTop, -d + 0.2, front, H);
      k.box(...x(edge + 0.2, p.width - 0.2), seat - 5, seat + 1, -d + back, end, soft, 1.8);
      if (loose) k.box(...x(edge + 0.6, p.width - 0.6), seat + 0.5, H, -d + back - 1, -d + back + 5.5, soft, 2.4);
    }
    return p.width;
  });
  const [x0, x1] = [-w + sides[0], w - sides[1]];
  const each = part ? 27 : Math.max(8, (x1 - x0) / Number(s.cushions));
  // Without arms the cushions run to the front corners; with thin arms they stop just inside.
  for (const [a, b] of split(x0, x1, each)) {
    k.box(a + 0.12, b - 0.12, seat - 5, seat + 1, -d + back - 0.5, front, soft, 1.9);
    if (loose) k.box(a + 0.4, b - 0.4, seat + 0.5, H, -d + back - 1.2, -d + back + 5.5, soft, 2.6);
  }
  if (!loose) backFace(k, s, x0 + 0.5, x1 - 0.5, seat + 1, H - 1.2, -d + back - 0.1);
}

function onLegs(k: Kit, s: Seat) {
  const { w, d, H, i, main, soft, trim } = k;
  const stool = /stool|counter|\bbar\b/i.test(i.label);
  const seat = s.back === "none" ? H : stool && H > 32 ? H * (H > 40 ? 0.68 : 0.72) : Math.min(19, H * 0.54);
  const pad = k.padded ? Math.min(3.6, seat * 0.22) : 1.3;
  const round = i.shape?.kind === "round";
  const curvy = round || i.shape?.kind === "barrel";
  const under = seat - pad;
  const spin = s.base === "wheels" || s.base === "star" || s.base === "disc";
  stand(k, s, under + 0.2);
  const A = s.arms === "none" ? 0 : s.arms === "thin" ? 1.7 : Math.min(3.2, w * 0.2);
  const hard = k.padded ? k.trim : main;

  if (s.back === "wrap") {
    const thick = k.padded ? Math.min(2.8, w * 0.16) : 1;
    const front = s.arms !== "slope" ? H - 0.5 : Math.min(H - 1, seat + (H - seat) * 0.45);
    const path = wrapPath(k, (t) => front + (H - front) * (1 - smooth((t - 0.2) / 0.6)));
    const inner = localOutline({ width: i.width - thick * 1.6, depth: i.depth - thick * 0.8, shape: round ? { kind: "round" } : { kind: "barrel" } }).map(([x, z]): Pt => [x, z + thick * 0.4]);
    k.add(slab(inner, under, seat + (k.padded ? 0.6 : 0), soft, k.padded ? 1.5 : 0.4), curve(path, under - 0.4, thick, main, thick * 0.48));
    if (s.surface === "channels") for (let n = 2, last: Spot | null = null; n < path.length - 2; n++) {
      const p: Spot = path[n];
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 2.6) continue;
      last = p;
      k.post(p.x + p.nx * thick * 0.9, p.z + p.nz * thick * 0.9, seat, p.top - 1.2, 0.9, soft);
    }
    return;
  }

  // The seat keeps clear of the arms, and of a base that is as wide as the piece.
  const sw = w - A;
  const rest = s.back === "none" ? 0 : k.padded ? 2.6 : 1.2;
  const plan = curvy ? scaled(k.outline, 0.97) : rounded(sw, d - rest * 0.35, k.padded ? 2.2 : 1.2).map(([x, z]): Pt => [x, z + rest * 0.35]);
  k.add(slab(plan, under, seat, k.padded ? soft : main, k.padded ? 1.5 : 0.45));
  if (s.back === "none") return;

  // Everything above the seat leans back a little, and ends flush with the back of the piece.
  const upper = new THREE.Group();
  const before = k.group.children.length;
  const lift = seat + (H - seat) * (spin || s.back === "curved" ? 0.16 : 0.12);
  const bw = Math.min(sw, w) - 0.2;
  const z = -d;
  if (s.back === "solid") {
    const bottom = k.padded && !spin ? seat - 1 : lift;
    k.add(panel("z", rounded(bw, (H - bottom) / 2, k.padded ? 3 : 1).map(([x, y]): Pt => [x, y + (H + bottom) / 2]), z, z + rest, main, k.padded ? 1.1 : 0.3));
    backFace(k, s, -bw + 1.4, bw - 1.4, bottom + 1.5, H - 1.6, z + rest - 0.1);
  }
  if (s.back === "curved") k.add(curve(backArc(k, 0.8, (t) => H - 1.6 * t ** 4, Math.max(bw, w * 0.9)), lift, k.padded ? 2.2 : 0.8, main, 1));
  if (s.back === "mesh") {
    const r = 0.55;
    const edge = rounded(bw - r, (H - lift) / 2 - r, 3).map(([x, y]): [number, number, number] => [x, y + (H + lift) / 2, z + 1]);
    edge.forEach((p, n) => k.bar(p, edge[(n + 1) % edge.length], r, k.paint("painted", i.accent ?? "#242427")));
    const net = new THREE.MeshStandardMaterial({ color: k.color, roughness: 0.9, transparent: true, opacity: 0.72, side: THREE.DoubleSide });
    const sheet = panel("z", rounded(bw - r, (H - lift) / 2 - r, 3).map(([x, y]): Pt => [x, y + (H + lift) / 2]), z + 0.9, z + 1.1, net);
    sheet.userData.own = true;
    k.add(sheet);
  }
  if (["slats", "ladder", "spindles", "cross"].includes(s.back)) {
    const m = hard;
    const posts = bw - 0.7;
    for (const x of [-posts, posts]) k.box(x - 0.7, x + 0.7, seat - 1, H - 0.6, z + 0.1, z + 1.4, m, 0.35);
    k.box(-bw, bw, H - (s.back === "spindles" ? 2 : 3), H, z, z + 1.5, m, 0.6);
    if (s.back === "slats") for (const [a, b] of split(-posts + 1, posts - 1, 3.4)) k.box((a + b) / 2 - 0.75, (a + b) / 2 + 0.75, seat - 0.6, H - 1, z + 0.35, z + 1, m, 0.2);
    if (s.back === "ladder") for (const t of [0.3, 0.55, 0.78]) k.box(-posts, posts, seat + (H - seat) * t - 1.1, seat + (H - seat) * t + 1.1, z + 0.35, z + 1.1, m, 0.3);
    if (s.back === "spindles") for (const [a, b] of split(-posts + 1, posts - 1, 2.5)) k.post((a + b) / 2, z + 0.75, seat - 0.6, H - 1, 0.32, m);
    if (s.back === "cross") for (const sign of [-1, 1]) k.bar([-posts * sign, seat + 1, z + 0.75], [posts * sign, H - 2, z + 0.75], 0.55, m);
  }
  if (spin && s.back !== "curved") k.box(-1.3, 1.3, seat - 1.5, lift + 3, z + 0.6, z + 1.6, k.paint("painted", "#2a2a2c"), 0.3);
  for (const m of k.group.children.slice(before)) upper.add(m);
  upper.position.set(0, seat, z);
  upper.children.forEach((m) => { m.position.y -= seat; m.position.z -= z; });
  const lean = s.back === "curved" ? 0.05 : 0.09;
  upper.rotation.x = -lean;
  upper.position.z += (H - seat) * Math.sin(lean);
  k.add(upper);

  if (A) for (const out of [-1, 1]) {
    const top = Math.min(H - 1, seat + 8.5);
    const [x0, x1] = out < 0 ? [-w, -w + A] : [w - A, w];
    if (s.arms === "thin") {
      const x = (x0 + x1) / 2;
      const [z0, z1] = [z + 2.2, d * 0.62];
      k.box(x - 0.9, x + 0.9, top - 1.1, top, z0, z1, k.trim, 0.45);
      // An office chair's arms rise from under the seat. Other frames carry on down to the legs.
      if (spin) k.box(x - 0.5, x + 0.5, under - 0.6, top - 0.8, (z0 + z1) / 2 - 1, (z0 + z1) / 2 + 1, k.trim, 0.3), k.box(Math.min(x, x - out * 5), Math.max(x, x - out * 5), under - 0.9, under - 0.1, (z0 + z1) / 2 - 1, (z0 + z1) / 2 + 1, k.trim, 0.2);
      else for (const at of [z0 + 0.8, z1 - 0.8]) k.box(x - 0.5, x + 0.5, under - 0.5, top - 0.8, at - 0.5, at + 0.5, k.trim, 0.2);
    } else arm(k, s, x0, x1, out, under, top, z + 1.6, d - 0.6, H);
  }
  void trim;
}

export function seating(k: Kit, s: Seat) {
  if (s.body === "full") upholstered(k, s);
  else onLegs(k, s);
}
