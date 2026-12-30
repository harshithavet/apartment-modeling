import * as THREE from "three";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { Piece } from "./kit.ts";

/** More than this makes a phone stutter once a few pieces are in a room. */
const MOST_TRIANGLES = 400_000;
const MOST_PARTS = 400;
const MOST_PIXELS = 1024;

export type ModelSize = { width: number; depth: number; height: number };
type Loaded = { root: THREE.Group; size: ModelSize };
type Entry = { ready: Promise<Loaded>; now?: Loaded };

/** Shared by the plan and the design screen, so a model is only read once. */
const entries = new Map<string, Entry>();
let loader: GLTFLoader | null = null;

function getLoader(): GLTFLoader {
  if (loader) return loader;
  const manager = new THREE.LoadingManager();
  // A model has to be complete in itself. It can't make the app fetch anything.
  manager.setURLModifier((url) => { if (!/^(?:blob|data):/.test(url)) throw new Error("outside file"); return url; });
  loader = new GLTFLoader(manager);
  loader.setDRACOLoader(new DRACOLoader().setWorkerLimit(2));
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

const mapsOf = (m: THREE.Material) => Object.entries(m).filter((e): e is [string, THREE.Texture] => e[1] instanceof THREE.Texture);

/** Shrinks big pictures, which use far more memory than their files suggest. */
async function shrink(textures: Set<THREE.Texture>) {
  for (const t of textures) {
    const image = t.image as ImageBitmap | HTMLImageElement | undefined;
    const most = Math.max(image?.width ?? 0, image?.height ?? 0);
    if (!image || most <= MOST_PIXELS || !(image instanceof ImageBitmap || image instanceof HTMLImageElement)) continue;
    const k = MOST_PIXELS / most;
    const small = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(image.width * k)), height: Math.max(1, Math.round(image.height * k)) });
    small.getContext("2d")!.drawImage(image, 0, 0, small.width, small.height);
    if (image instanceof ImageBitmap) image.close();
    t.image = small;
    t.needsUpdate = true;
  }
}

function free(root: THREE.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    for (const m of [o.material].flat() as THREE.Material[]) {
      for (const [, t] of mapsOf(m)) t.dispose();
      m.dispose();
    }
  });
}

async function read(data: ArrayBuffer): Promise<Loaded> {
  let scene: THREE.Group;
  try {
    ({ scene } = await getLoader().parseAsync(data, ""));
  } catch {
    throw new Error("That 3D model couldn't be read.");
  }
  let triangles = 0;
  const meshes: THREE.Mesh[] = [];
  const extras: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh || o instanceof THREE.Light || o instanceof THREE.Camera || o instanceof THREE.Line || o instanceof THREE.Points) extras.push(o);
    else if (o instanceof THREE.Mesh) {
      meshes.push(o);
      triangles += ((o.geometry.index ?? o.geometry.getAttribute("position"))?.count ?? 0) / 3 * (o instanceof THREE.InstancedMesh ? o.count : 1);
    }
  });
  const refuse = (why: string) => { free(scene); return new Error(why); };
  if (triangles > MOST_TRIANGLES || meshes.length > MOST_PARTS) throw refuse("That 3D model is too detailed to run smoothly on a phone.");
  for (const o of extras) if (!o.children.length) o.removeFromParent();
  const textures = new Set<THREE.Texture>();
  for (const m of meshes) {
    m.castShadow = m.receiveShadow = true;
    // Copies in the plan share this, so removing one piece must not free it.
    m.userData.shared = true;
    for (const one of [m.material].flat() as THREE.Material[]) for (const [, t] of mapsOf(one)) textures.add(t);
  }
  await shrink(textures);
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene, true);
  const s = box.getSize(new THREE.Vector3());
  if (!meshes.length || ![s.x, s.y, s.z].every((v) => Number.isFinite(v)) || Math.max(s.x, s.z) <= 0 || s.y <= 0) throw refuse("That 3D model is empty.");
  // These files are measured in meters.
  const inch = 1 / 0.0254;
  return { root: scene, size: { width: s.x * inch, depth: s.z * inch, height: s.y * inch } };
}

function put(id: string, data: Promise<ArrayBuffer>): Entry {
  const entry: Entry = { ready: data.then(read) };
  entry.ready.then((l) => {
    entry.now = l;
    // Dropped while it was loading.
    if (entries.get(id) !== entry && ![...entries.values()].includes(entry)) free(l.root);
  }, () => {});
  entries.set(id, entry);
  return entry;
}

function drop(id: string) {
  const e = entries.get(id);
  entries.delete(id);
  if (e?.now) free(e.now.root);
}

/** Reads a file that isn't stored yet, and keeps it under a temporary name. */
export async function openModel(data: ArrayBuffer): Promise<{ id: string; size: ModelSize }> {
  const id = `new-${crypto.randomUUID()}`;
  // Only the latest few are ever on screen.
  for (const old of [...entries.keys()].filter((k) => k.startsWith("new-")).slice(0, -2)) drop(old);
  try {
    return { id, size: (await put(id, Promise.resolve(data)).ready).size };
  } catch (e) {
    entries.delete(id);
    throw e;
  }
}

/** Once a file is stored, what was read is kept under its real name. */
export function renameModel(from: string, to: string) {
  const e = entries.get(from);
  if (!e) return;
  entries.delete(from);
  entries.set(to, e);
}

/** Fetches a stored model unless it is here already. */
export const loadModel = (id: string): Promise<Loaded> =>
  (entries.get(id) ?? put(id, fetch(`/api/model?id=${encodeURIComponent(id)}`).then((r) => { if (!r.ok) throw new Error("That 3D model is gone."); return r.arrayBuffer(); }))).ready;
export const hasModel = (id: string): boolean => !!entries.get(id)?.now;

/** Frees stored models that are no longer in the plan. */
export function keepModels(ids: Set<string>) {
  for (const id of [...entries.keys()]) if (!id.startsWith("new-") && !ids.has(id)) drop(id);
}

/** The model at the piece's exact size, standing on the floor. Null until it has loaded. */
export function placeModel(i: Piece, H: number): THREE.Group | null {
  const found = i.model && entries.get(i.model.id)?.now;
  if (!found) return null;
  const turned = new THREE.Group();
  turned.add(found.root.clone());
  turned.rotation.y = (-(i.model!.turn ?? 0) * Math.PI) / 180;
  const sized = new THREE.Group();
  sized.add(turned);
  sized.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(sized, true);
  const s = box.getSize(new THREE.Vector3());
  sized.scale.set(i.width / s.x, H / s.y, i.depth / s.z);
  sized.position.set(-((box.min.x + box.max.x) / 2) * sized.scale.x, -box.min.y * sized.scale.y, -((box.min.z + box.max.z) / 2) * sized.scale.z);
  const out = new THREE.Group();
  out.add(sized);
  return out;
}
