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

/** Frees what a group holds on the graphics card. Materials are shared, so they stay. */
export function discard(group: THREE.Object3D) {
  group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  group.removeFromParent();
}
