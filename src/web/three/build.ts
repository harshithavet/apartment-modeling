import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Pt } from "../../core/geometry.ts";

/** How high walls and closet doors are cut when seen from above. */
export const CUT = 30;

/** Sets texture positions in inches, with the pattern running along the longer side of each face. */
export function inInches<T extends THREE.BufferGeometry>(geometry: T): T {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3()).toArray();
  const p = geometry.getAttribute("position");
  const n = geometry.getAttribute("normal");
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const normal = [n.getX(i), n.getY(i), n.getZ(i)].map(Math.abs);
    const facing = normal.indexOf(Math.max(...normal));
    const [a, b] = [0, 1, 2].filter((k) => k !== facing).sort((x, y) => size[y] - size[x]);
    const at = [p.getX(i), p.getY(i), p.getZ(i)];
    uv.set([at[a], at[b]], i * 2);
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

export function solid(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[]): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** A box given by its edges: x and z across the floor, y up. */
export function block(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, material: THREE.Material, round = 0): THREE.Mesh {
  const [w, h, d] = [Math.max(0.05, x1 - x0), Math.max(0.05, y1 - y0), Math.max(0.05, z1 - z0)];
  const r = Math.min(round, w / 2.1, h / 2.1, d / 2.1);
  const mesh = solid(inInches(r > 0.05 ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d)), material);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return mesh;
}

/** A flat shape raised between two heights, with softened edges that stay inside it. */
export function slab(outline: Pt[], y0: number, y1: number, material: THREE.Material, soft = 0): THREE.Mesh {
  const bevel = Math.min(soft, (y1 - y0) / 2.1);
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, -y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: y1 - y0 - bevel * 2, bevelEnabled: bevel > 0.02, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3,
  });
  geometry.rotateX(-Math.PI / 2).translate(0, y0 + bevel, 0);
  return solid(inInches(geometry), material);
}

export function rod(x: number, z: number, y0: number, y1: number, radius: number, material: THREE.Material, foot = radius): THREE.Mesh {
  const mesh = solid(inInches(new THREE.CylinderGeometry(radius, foot, y1 - y0, 20)), material);
  mesh.position.set(x, (y0 + y1) / 2, z);
  return mesh;
}

/** Frees what a group holds on the graphics card. Shared materials stay; a piece's own are marked. */
export function discard(group: THREE.Object3D) {
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (!o.userData.shared) o.geometry.dispose();
    if (o.userData.own) (o.material as THREE.Material).dispose();
  });
  group.removeFromParent();
}

/** A round bar between any two points. */
export function bar(a: [number, number, number], b: [number, number, number], radius: number, material: THREE.Material, end = radius): THREE.Mesh {
  const [from, to] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const along = to.clone().sub(from);
  const mesh = solid(inInches(new THREE.CylinderGeometry(end, radius, along.length(), 16)), material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize());
  return mesh;
}

/** A flat outline drawn on an upright plane and pushed out along x (points are z, y) or z (points are x, y). */
export function panel(axis: "x" | "z", points: Pt[], from: number, to: number, material: THREE.Material, soft = 0): THREE.Mesh {
  const bevel = Math.min(soft, (to - from) / 2.1);
  const geometry = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([a, y]) => new THREE.Vector2(axis === "x" ? -a : a, y))), {
    depth: to - from - bevel * 2, bevelEnabled: bevel > 0.02, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3,
  });
  geometry.translate(0, 0, from + bevel);
  if (axis === "x") geometry.rotateY(Math.PI / 2);
  return solid(inInches(geometry), material);
}

/** A spot along a curved wall: a point on its outer side and the direction to its inner side. */
export type Spot = { x: number; z: number; nx: number; nz: number; top: number };

/** A padded wall that follows a curve, such as the back of a barrel chair. Its height can change along the way. */
export function curve(path: Spot[], bottom: number, thick: number, material: THREE.Material, soft: number): THREE.Mesh {
  const r = Math.max(0.05, Math.min(soft, thick / 2.1));
  // The rounded ends need room, so points crowding them are left out.
  const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z) > r * 1.4;
  const spots = path.filter((s, n) => n === 0 || n === path.length - 1 || (far(s, path[0]) && far(s, path.at(-1)!)));
  type Ring = Spot & { inset: number };
  const rings: Ring[] = spots.map((s) => ({ ...s, inset: 0 }));
  // Rounds off both ends.
  for (const [end, next] of [[0, 1], [spots.length - 1, spots.length - 2]]) {
    const [p, q] = [spots[end], spots[next]];
    const long = Math.hypot(p.x - q.x, p.z - q.z) || 1;
    const [tx, tz] = [(p.x - q.x) / long, (p.z - q.z) / long];
    const cap = [0.35, 0.7, 1].map((k): Ring => ({ ...p, x: p.x + tx * r * (Math.sin((k * Math.PI) / 2) - 1), z: p.z + tz * r * (Math.sin((k * Math.PI) / 2) - 1), inset: r * (1 - Math.cos((k * Math.PI) / 2)) }));
    const first: Ring = { ...p, x: p.x - tx * r, z: p.z - tz * r, inset: 0 };
    if (end === 0) rings.splice(0, 1, ...cap.reverse(), first);
    else rings.splice(-1, 1, first, ...cap);
  }
  const at: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const around = 21;
  let along = 0;
  rings.forEach((s, n) => {
    if (n) along += Math.hypot(s.x - rings[n - 1].x, s.z - rings[n - 1].z);
    const [u0, u1, v0, v1] = [s.inset, thick - s.inset, bottom + s.inset, s.top - s.inset];
    const k = Math.max(0.01, Math.min(r - s.inset * 0.6, (u1 - u0) / 2.02, (v1 - v0) / 2.02));
    const ring: Pt[] = [];
    for (const [cu, cv, start] of [[u0 + k, v0 + k, Math.PI], [u1 - k, v0 + k, Math.PI * 1.5], [u1 - k, v1 - k, 0], [u0 + k, v1 - k, Math.PI / 2]]) {
      for (let a = 0; a < 5; a++) ring.push([cu + k * Math.cos(start + (a * Math.PI) / 8), cv + k * Math.sin(start + (a * Math.PI) / 8)]);
    }
    ring.push(ring[0]);
    let up = 0;
    ring.forEach(([u, v], m) => {
      if (m) up += Math.hypot(u - ring[m - 1][0], v - ring[m - 1][1]);
      at.push(s.x + s.nx * u, v, s.z + s.nz * u);
      uv.push(along, up);
      if (n && m) { const [a, b, c, d] = [(n - 1) * around + m - 1, (n - 1) * around + m, n * around + m, n * around + m - 1]; index.push(a, b, c, a, c, d); }
    });
  });
  for (const [ring, flip] of [[0, true], [rings.length - 1, false]] as const) for (let m = 1; m < around - 2; m++) {
    const base = ring * around;
    index.push(base, ...(flip ? [base + m + 1, base + m] : [base + m, base + m + 1]));
  }
  // The faces must point outward whichever way the curve runs.
  let volume = 0;
  const p = (k: number) => new THREE.Vector3(at[k * 3], at[k * 3 + 1], at[k * 3 + 2]);
  for (let t = 0; t < index.length; t += 3) volume += p(index[t]).dot(p(index[t + 1]).cross(p(index[t + 2])));
  if (volume < 0) for (let t = 0; t < index.length; t += 3) [index[t], index[t + 1]] = [index[t + 1], index[t]];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return solid(geometry, material);
}

/** A padded face pulled in at evenly spaced buttons. It bulges toward +z from `z`. */
export function tufted(x0: number, x1: number, y0: number, y1: number, z: number, material: THREE.Material, button: THREE.Material): THREE.Mesh[] {
  const [w, h] = [x1 - x0, y1 - y0];
  const [columns, rows] = [Math.max(2, Math.round(w / 8)), Math.max(1, Math.round(h / 7))];
  const spots: Pt[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns - (r % 2); c++) spots.push([((c + 0.5 + (r % 2) / 2) * w) / columns, ((r + 0.5) * h) / rows]);
  const geometry = new THREE.PlaneGeometry(w, h, Math.min(90, Math.round(w)), Math.min(40, Math.round(h * 1.5)));
  geometry.translate(w / 2, h / 2, 0);
  const p = geometry.getAttribute("position");
  for (let k = 0; k < p.count; k++) {
    const [x, y] = [p.getX(k), p.getY(k)];
    const near = Math.min(...spots.map((s) => Math.hypot(s[0] - x, s[1] - y)));
    const edge = Math.min(1, Math.min(x, w - x, y, h - y) / 1.2);
    p.setZ(k, 1.1 * edge * (1 - Math.exp(-near / 1.6)));
  }
  geometry.computeVertexNormals();
  const face = solid(inInches(geometry), material);
  face.position.set(x0, y0, z);
  return [face, ...spots.map(([x, y]) => {
    const b = solid(new THREE.SphereGeometry(0.42, 10, 8).scale(1, 1, 0.5), button);
    b.position.set(x0 + x, y0 + y, z + 0.15);
    return b;
  })];
}
