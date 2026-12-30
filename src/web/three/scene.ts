import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { collide, wallPieces, type Pt } from "../../core/geometry.ts";
import type { Item, Layout } from "../../core/schema.ts";
import { localOutline } from "../../core/shape.ts";
import { DEFAULT_LOOK } from "../../core/solid.ts";
import { spaces } from "../../core/spaces.ts";
import { discard } from "./build.ts";
import { createCornerShading } from "./corners.ts";
import type { Seen } from "./fixtures.ts";
import { buildFurniture } from "./furniture.ts";
import { createPalette } from "./materials.ts";
import { hasModel, keepModels, loadModel } from "./models.ts";
import { buildStructure, type Structure } from "./structure.ts";

export type Host = {
  select(id: string | null): void;
  /** Dragging goes through the same code as the flat plan. */
  grab(id: string): void;
  drag(change: { x: number; y: number } | { rotation: number }, free: boolean): void;
  drop(): void;
};

export type Scene = {
  update(l: Layout, selected: string | null, warned: Set<string>): void;
  show(on: boolean): void;
  zoom(factor: number): void;
  frame(): void;
  /** Stands inside at eye level, or goes back above. Returns whether it is now inside. */
  toggleEye(): boolean;
  middle(): Pt;
};

const EYE = 64;
const COLORS = { selected: "#3a4fc4", warned: "#cf2436" };

export function createScene(canvas: HTMLCanvasElement, host: Host): Scene {
  const small = matchMedia("(max-width: 860px), (pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#dbe7ef");
  const soft = new THREE.PMREMGenerator(renderer);
  scene.environment = soft.fromScene(new RoomEnvironment(), 0.04).texture;
  soft.dispose();
  const sky = new THREE.HemisphereLight("#ffffff", "#ddd5ca", 0.9);
  const sun = new THREE.DirectionalLight("#fff6ea", 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  sun.shadow.radius = 4;
  scene.add(sky, sun, sun.target);

  const { paint, keep } = createPalette(Math.min(8, renderer.capabilities.getMaxAnisotropy()), () => redraw(true));
  const ground = new THREE.Mesh(new THREE.CircleGeometry(6000, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: "#d5dee4", roughness: 1 }));
  ground.position.y = -1;
  ground.receiveShadow = true;
  scene.add(ground);

  const camera = new THREE.PerspectiveCamera(38, 1, 4, 9000);
  const pieces = new Map<string, { key: string; group: THREE.Group }>();
  const marks = new THREE.Group();
  scene.add(marks);
  let structure: Structure | null = null;
  let structureKey = "";
  let layout: Layout | null = null;
  let selected: string | null = null;
  let warnedNow = new Set<string>();
  let shown = false;
  let framed = false;
  let queued = false;

  // Soft shading in corners and under furniture. It is slow, so it is added once things stop moving.
  const refine = small ? null : createCornerShading(renderer, scene, camera);
  let still: ReturnType<typeof setTimeout> | undefined;

  // ---------- drawing, only when something changed ----------
  function redraw(shadows = false) {
    if (shadows) renderer.shadowMap.needsUpdate = true;
    if (queued || !shown) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!shown) return;
      if (eye.on ? eye.step() : controls.update()) redraw();
      if (lowerWalls()) renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      clearTimeout(still);
      if (refine) still = setTimeout(() => { if (shown && !queued) refine(); }, 160);
    });
  }

  /** From above, cuts down every wall that has a room behind it, leaving the far outside walls standing. */
  function lowerWalls(): boolean {
    if (!structure) return false;
    let changed = structure.ceiling.visible !== eye.on;
    structure.ceiling.visible = eye.on;
    const toward = new THREE.Vector2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    const flat = toward.length() / Math.max(1, camera.position.distanceTo(controls.target));
    toward.normalize();
    for (const w of structure.walls) {
      const side = w.normal.dot(toward) > 0 ? -1 : 1;
      const low = !eye.on && (flat < 0.15 || structure.indoors(w.middle.x + w.normal.x * side * 14, w.middle.y + w.normal.y * side * 14));
      if (w.low.visible === low) continue;
      w.low.visible = low;
      w.full.visible = !low;
      changed = true;
    }
    // From above, lights and cabinets on cut-down walls would hang in the air over the room.
    for (const { group } of pieces.values()) for (const part of group.children) {
      const how = part.userData.seen as Seen | undefined;
      if (!how) continue;
      const facing = Math.sin(group.rotation.y) * toward.x + Math.cos(group.rotation.y) * toward.y;
      const visible = how === "above" ? !eye.on : eye.on || (how === "front" && facing > 0.05 && flat >= 0.15);
      changed ||= part.visible !== visible;
      part.visible = visible;
    }
    return changed;
  }

  function size() {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement!;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    redraw();
  }

  // ---------- content ----------
  function extent(l: Layout): THREE.Box3 {
    const box = new THREE.Box3();
    for (const w of l.walls) for (const [x, y] of [w.from, w.to]) box.expandByPoint(new THREE.Vector3(x, 0, y));
    for (const i of l.furniture) box.expandByPoint(new THREE.Vector3(i.x, 0, i.y));
    if (box.isEmpty()) box.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(360, 0, 240));
    return box.expandByVector(new THREE.Vector3(30, 0, 30));
  }

  function aimSun(l: Layout) {
    const box = extent(l);
    const middle = box.getCenter(new THREE.Vector3());
    const reach = box.getSize(new THREE.Vector3()).length() / 2 + 60;
    sun.target.position.copy(middle);
    sun.position.copy(middle).add(new THREE.Vector3(0.62, 0.95, 0.5).normalize().multiplyScalar(reach * 2));
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 4 });
    sun.shadow.camera.updateProjectionMatrix();
  }

  function mark(l: Layout, warned: Set<string>) {
    for (const m of [...marks.children]) discard(m);
    for (const i of l.furniture) {
      if (i.id !== selected && (eye.on || !warned.has(i.id))) continue;
      const color = i.id === selected ? COLORS.selected : COLORS.warned;
      const flat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
      const g = new THREE.Group();
      place(g, i);
      const edge = localOutline(i);
      edge.forEach((a, k) => {
        const b = edge[(k + 1) % edge.length];
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(long + 1.6, 0.5, 1.6), flat);
        strip.position.set((a[0] + b[0]) / 2, 0.8, (a[1] + b[1]) / 2);
        strip.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        g.add(strip);
      });
      if (i.id === selected) {
        // The handle for turning sits in front of the piece.
        const z = i.depth / 2 + 12;
        const knob = new THREE.Mesh(new THREE.SphereGeometry(small ? 5 : 3.6, 20, 14), flat);
        knob.position.set(0, 4, z);
        knob.userData.turn = true;
        const stem = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 12), flat);
        stem.position.set(0, 0.8, z - 6);
        g.add(knob, stem);
      }
      marks.add(g);
    }
  }

  const place = (g: THREE.Object3D, i: Item) => {
    g.position.set(i.x, 0, i.y);
    g.rotation.y = (-i.rotation * Math.PI) / 180;
  };

  function update(l: Layout, chosen: string | null, warned: Set<string>) {
    layout = l;
    selected = chosen;
    warnedNow = warned;
    if (!shown) return;
    const key = JSON.stringify([l.walls, l.openings, l.look]);
    if (key !== structureKey) {
      if (structure) discard(structure.group);
      structure = buildStructure(l, paint);
      structureKey = key;
      scene.add(structure.group);
      aimSun(l);
    }
    const all = [...l.fixtures, ...l.furniture];
    for (const [id, p] of pieces) if (!all.some((i) => i.id === id)) { discard(p.group); pieces.delete(id); }
    for (const i of all) {
      const { x: _x, y: _y, rotation: _r, ...looks } = i;
      // Until its own 3D model arrives, a piece is drawn the usual way.
      const real = !!i.model && hasModel(i.model.id);
      if (i.model && !real) void loadModel(i.model.id).then(() => { if (shown && layout) update(layout, selected, warnedNow); }, () => {});
      const itemKey = JSON.stringify([looks, real]);
      let p = pieces.get(i.id);
      if (p?.key !== itemKey) {
        if (p) discard(p.group);
        p = { key: itemKey, group: buildFurniture(i, paint) };
        if (l.furniture.includes(i)) p.group.userData.id = i.id;
        pieces.set(i.id, p);
        scene.add(p.group);
      }
      place(p.group, i);
      // Rugs sit just above the floor so the two don't flicker together.
      if (i.layer === "floor") p.group.position.y = 0.12;
      if (i.lift) p.group.position.y = i.lift;
    }
    keep(new Set(l.furniture.flatMap((i) => (i.design ? [JSON.stringify(i.design)] : []))));
    keepModels(new Set(all.flatMap((i) => (i.model ? [i.model.id] : []))));
    mark(l, warned);
    if (!framed) { framed = true; frame(); }
    redraw(true);
  }

  // ---------- pointer ----------
  const ray = new THREE.Raycaster();
  const aim = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    return ray;
  };
  const onLevel = (e: PointerEvent, y: number) => aim(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());

  type Hold =
    | { kind: "move"; id: string; level: number; dx: number; dy: number }
    | { kind: "turn"; id: string }
    | { kind: "empty"; x: number; y: number; yaw: number; pitch: number };
  let hold: (Hold & { pointer: number; moved: boolean; startX: number; startY: number }) | null = null;

  function hitAt(e: PointerEvent): { turn: true } | { id: string; level: number; at: THREE.Vector3 } | null {
    const solidWalls = structure?.walls.map((w) => (w.low.visible ? w.low : w.full)) ?? [];
    const hits = aim(e).intersectObjects([...marks.children, ...[...pieces.values()].map((p) => p.group), ...solidWalls], true).filter((h) => {
      for (let o: THREE.Object3D | null = h.object; o; o = o.parent) if (!o.visible) return false;
      return true;
    });
    const knob = hits.find((h) => h.object.userData.turn);
    if (knob) return { turn: true };
    for (const h of hits) {
      if (marks.children.includes(h.object.parent!)) continue;
      // A wall in front hides what is behind it.
      for (let o: THREE.Object3D | null = h.object; o; o = o.parent) if (o.userData.id) return { id: o.userData.id, level: h.point.y, at: h.point };
      return null;
    }
    return null;
  }

  // Registered before the orbit controls, so grabbing a piece can switch them off first.
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || hold || !layout) {
      // A second finger means zooming, not dragging.
      if (hold && hold.kind !== "empty") release(false);
      return;
    }
    const base = { pointer: e.pointerId, moved: false, startX: e.clientX, startY: e.clientY };
    const hit = hitAt(e);
    const item = hit && ("turn" in hit ? layout.furniture.find((i) => i.id === selected) : layout.furniture.find((i) => i.id === hit.id));
    if (hit && item) {
      controls.enabled = false;
      canvas.setPointerCapture(e.pointerId);
      hold = "turn" in hit ? { ...base, kind: "turn", id: item.id } : { ...base, kind: "move", id: item.id, level: hit.level, dx: item.x - hit.at.x, dy: item.y - hit.at.z };
      host.grab(item.id);
    } else hold = { ...base, kind: "empty", x: e.clientX, y: e.clientY, yaw: eye.yaw, pitch: eye.pitch };
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!hold || e.pointerId !== hold.pointer) return;
    if (!hold.moved && Math.hypot(e.clientX - hold.startX, e.clientY - hold.startY) < 4) return;
    hold.moved = true;
    if (hold.kind === "empty") {
      if (eye.on) {
        eye.yaw = hold.yaw + (e.clientX - hold.x) * 0.004;
        eye.pitch = Math.max(-1.2, Math.min(1.2, hold.pitch + (e.clientY - hold.y) * 0.004));
        redraw();
      }
      return;
    }
    const { id } = hold;
    const item = layout?.furniture.find((i) => i.id === id);
    const p = item && onLevel(e, hold.kind === "move" ? hold.level : 4);
    // Near the horizon a small movement would throw the piece far away.
    if (!item || !p || p.distanceTo(camera.position) > 3000) return;
    if (hold.kind === "move") host.drag({ x: p.x + hold.dx, y: p.z + hold.dy }, e.altKey);
    else {
      const angle = (Math.atan2(p.z - item.y, p.x - item.x) * 180) / Math.PI - 90;
      const step = e.altKey ? 1 : 15;
      host.drag({ rotation: ((Math.round(angle / step) * step) % 360 + 360) % 360 }, e.altKey);
    }
  });

  function release(tapped: boolean, e?: PointerEvent) {
    const h = hold;
    hold = null;
    controls.enabled = !eye.on;
    if (!h) return;
    if (h.kind !== "empty") host.drop();
    else if (tapped && !h.moved) {
      if (eye.on && e) eye.walk(e);
      else host.select(null);
    }
  }
  canvas.addEventListener("pointerup", (e) => { if (e.pointerId === hold?.pointer) release(true, e); });
  canvas.addEventListener("pointercancel", (e) => { if (e.pointerId === hold?.pointer) release(false); });

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.maxPolarAngle = 1.45;
  controls.minDistance = 60;
  controls.maxDistance = 3000;
  controls.addEventListener("change", () => redraw());

  // ---------- eye level ----------
  const eye = {
    on: false,
    yaw: 0,
    pitch: 0,
    goal: null as THREE.Vector3 | null,
    before: { position: new THREE.Vector3(), target: new THREE.Vector3() },
    /** Moves the camera along. Returns whether there is further to go. */
    step(): boolean {
      if (this.goal) {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) camera.position.copy(this.goal);
        else camera.position.lerp(this.goal, 0.14);
        if (camera.position.distanceTo(this.goal) < 0.5) this.goal = null;
      }
      camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
      return !!this.goal;
    },
    /** Goes toward a spot on the floor, stopping short of walls and windows. */
    walk(e: PointerEvent) {
      const p = onLevel(e, 0);
      if (!p || !layout) return;
      const l = layout;
      const walls = l.walls.flatMap((w) => wallPieces(l, w));
      const from = camera.position.clone().setY(0);
      const way = p.clone().sub(from);
      const far = Math.min(way.length(), 400);
      way.normalize();
      let reached = 0;
      for (let d = 2; d <= far; d += 2) {
        const [x, y] = [from.x + way.x * d, from.z + way.z * d];
        if (collide([[[x - 7, y - 7], [x + 7, y - 7], [x + 7, y + 7], [x - 7, y + 7]]], walls)) break;
        reached = d;
      }
      this.goal = from.addScaledVector(way, reached).setY(EYE);
      redraw();
    },
  };

  function toggleEye(): boolean {
    eye.on = !eye.on;
    controls.enabled = !eye.on;
    eye.goal = null;
    if (eye.on) {
      eye.before.position.copy(camera.position);
      eye.before.target.copy(controls.target);
      const room = layout && spaces(layout).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      const t = controls.target;
      if (room) {
        // Stand in one end of the biggest room, looking down its length.
        const wide = room.width >= room.height;
        camera.position.set(room.x + (wide ? 30 : room.width / 2), EYE, room.y + (wide ? room.height / 2 : room.height - 30));
        eye.yaw = wide ? -Math.PI / 2 : 0;
      } else camera.position.set(t.x, EYE, t.z + 100);
      eye.pitch = -0.12;
      camera.fov = 68;
    } else {
      camera.position.copy(eye.before.position);
      controls.target.copy(eye.before.target);
      camera.fov = 38;
    }
    // Inside, the ceiling blocks the sky, so lamps and bounced light take over.
    scene.environmentIntensity = eye.on ? 0.68 : 0.5;
    sky.intensity = eye.on ? 1.3 : 0.9;
    camera.updateProjectionMatrix();
    if (layout) mark(layout, warnedNow);
    redraw(true);
    return eye.on;
  }
  scene.environmentIntensity = 0.5;

  function frame() {
    if (!layout) return;
    if (eye.on) { toggleEye(); }
    const box = extent(layout);
    const span = box.getSize(new THREE.Vector3());
    const middle = box.getCenter(new THREE.Vector3());
    const half = (camera.fov * Math.PI) / 360;
    const wide = Math.atan(Math.tan(half) * camera.aspect);
    const away = Math.max((span.z * 0.5) / Math.tan(half), (span.x * 0.56) / Math.tan(wide)) + 90;
    controls.target.copy(middle);
    camera.position.copy(middle).add(new THREE.Vector3(0.12, 1, 0.6).normalize().multiplyScalar(away * 1.08));
    redraw();
  }

  new ResizeObserver(size).observe(canvas.parentElement!);
  if (import.meta.env.MODE === "test") {
    // Lets browser tests find a point of the plan on screen.
    Object.assign(window, { view3d: { scene, camera, renderer, at: (x: number, y: number, up = 0) => {
      const v = new THREE.Vector3(x, up, y).project(camera);
      const r = canvas.getBoundingClientRect();
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    } } });
  }

  return {
    update, frame, toggleEye,
    show(on) { shown = on; if (on) size(); },
    zoom(factor) {
      if (eye.on) { camera.fov = Math.min(85, Math.max(30, camera.fov / factor)); camera.updateProjectionMatrix(); } else {
        const d = camera.position.clone().sub(controls.target);
        camera.position.copy(controls.target).add(d.setLength(Math.min(3000, Math.max(60, d.length() / factor))));
      }
      redraw();
    },
    middle: () => (eye.on ? [camera.position.x - Math.sin(eye.yaw) * 60, camera.position.z - Math.cos(eye.yaw) * 60] : [controls.target.x, controls.target.z]),
  };
}
