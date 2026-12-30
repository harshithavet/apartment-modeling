import { bounds, collide, parts, warnings } from "../core/geometry.ts";
import { colorOf, PRESETS } from "../core/presets.ts";
import type { Item, Layout, Operation, Piece } from "../core/schema.ts";
import { same } from "../core/shape.ts";
import { colorIn3D, heightOf, materialOf } from "../core/solid.ts";
import { guess, openDesigner, save } from "./designer.ts";
import { round, snap } from "./drag.ts";
import { createFinishes } from "./finishes.ts";
import { createPlanner } from "./planner.ts";
import { fmt, renderBackdrop, renderItems, renderSizes, renderStructure } from "./render.ts";
import { readProduct } from "./product.ts";
import { createShapeEditor } from "./shape.ts";
import { createStoreImport } from "./store.ts";
import type { Scene } from "./three/scene.ts";

type Changes = Extract<Operation, { op: "update" }>["changes"];
type NewItem = Extract<Operation, { op: "add" }>["item"];

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const svg = $<SVGSVGElement>("#plan");
const inspector = $<HTMLFormElement>("#inspector");
const field = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

const showSizes = $<HTMLInputElement>("#show-sizes");
showSizes.checked = localStorage.getItem("room-sizes") !== "off";
showSizes.onchange = () => { localStorage.setItem("room-sizes", showSizes.checked ? "on" : "off"); draw(); };

/** The last saved layout. */
let server: Layout | null = null;
/** What is on screen: the saved layout plus any edit still in progress. */
let layout: Layout | null = null;
let selected: string | null = null;
let drag: { pointer: number; id: string; start: Item; dx: number; dy: number; moved: boolean } | null = null;
let pan: { pointer: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null;
let pending = 0;
let queue: Promise<unknown> = Promise.resolve();
/** Each entry is the operations that reverse one edit. */
const undo: Operation[][] = [];
let in3D = false;
let scene: Scene | null = null;

// ---------- view ----------
const view = { x: -24, y: -24, scale: 2.5 }; // scale is pixels per inch
let framed = false;

function applyView() {
  const w = svg.clientWidth / view.scale;
  const h = svg.clientHeight / view.scale;
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${w} ${h}`);
  const grid = $("#grid");
  for (const [k, v] of Object.entries({ x: view.x, y: view.y, width: w, height: h })) grid.setAttribute(k, String(v));
  const feet = [1, 2, 5, 10, 20, 50, 100].find((f) => f * 12 * view.scale >= 60) ?? 100;
  $("#scale-text").textContent = `${feet} ft (${feet * 12} in)`;
  $("#scale-bar").style.width = `${feet * 12 * view.scale}px`;
}

const toPlan = (e: { clientX: number; clientY: number }) => {
  const r = svg.getBoundingClientRect();
  return { x: view.x + (e.clientX - r.left) / view.scale, y: view.y + (e.clientY - r.top) / view.scale };
};

function zoom(factor: number, at?: { clientX: number; clientY: number }) {
  const r = svg.getBoundingClientRect();
  const client = at ?? { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  const before = toPlan(client);
  view.scale = Math.min(20, Math.max(0.2, view.scale * factor));
  const after = toPlan(client);
  view.x += before.x - after.x;
  view.y += before.y - after.y;
  applyView();
}

function fit() {
  // A blank canvas shows about 30 by 20 feet.
  let box = { left: 0, top: 0, right: 360, bottom: 240 };
  if (layout) {
    const all = [...layout.furniture, ...layout.fixtures].map((i) => bounds(i));
    const pts = [...layout.rooms.flatMap((r) => r.points), ...layout.walls.flatMap((w) => [w.from, w.to])];
    all.push(...pts.map(([x, y]) => ({ left: x, right: x, top: y, bottom: y })));
    const pic = layout.background;
    if (pic) all.push({ left: pic.x, top: pic.y, right: pic.x + pic.width, bottom: pic.y + pic.height });
    if (all.length) {
      box = {
        left: Math.min(...all.map((b) => b.left)), top: Math.min(...all.map((b) => b.top)),
        right: Math.max(...all.map((b) => b.right)), bottom: Math.max(...all.map((b) => b.bottom)),
      };
    }
  }
  const pad = 24;
  const w = box.right - box.left + pad * 2;
  const h = box.bottom - box.top + pad * 2;
  view.scale = Math.min(6, svg.clientWidth / w, svg.clientHeight / h);
  view.x = box.left - pad - (svg.clientWidth / view.scale - w) / 2;
  view.y = box.top - pad - (svg.clientHeight / view.scale - h) / 2;
  applyView();
}

// ---------- drawing ----------
const find = (id: string | null) => layout?.furniture.find((i) => i.id === id);

function draw() {
  if (!layout) return;
  if (!find(selected)) selected = null;
  const found = warnings(layout);
  renderBackdrop($("#backdrop"), layout);
  renderStructure($("#structure"), layout);
  renderSizes($("#sizes"), layout, showSizes.checked);
  renderItems($("#items"), layout, selected, found);

  if (in3D) {
    scene?.update(layout, selected, new Set(found.flatMap((w) => w.ids)));
    finishes.draw();
  }

  $("#name").textContent = layout.name;
  $("#count").textContent = layout.furniture.length === 1 ? "1 piece" : `${layout.furniture.length} pieces`;
  $("#empty").hidden = in3D || planner.active() || !!layout.background || layout.furniture.length + layout.rooms.length + layout.walls.length > 0;
  $<HTMLButtonElement>("#undo").disabled = undo.length === 0;

  $("#warnings").hidden = found.length === 0;
  $("#warnings ul").replaceChildren(...found.map((w) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.textContent = w.message;
    b.onclick = () => { selected = w.ids[0]; draw(); };
    li.append(b);
    return li;
  }));

  const item = find(selected);
  inspector.hidden = !item;
  $("#hint").hidden = !!item || planner.active();
  planner.draw();
  drawLibrary();
  if (item) {
    const switched = inspector.dataset.id !== item.id;
    inspector.dataset.id = item.id;
    const values = { label: item.label, width: fmt(item.width), depth: fmt(item.depth), x: fmt(item.x), y: fmt(item.y), rotation: fmt(item.rotation), color: in3D ? colorIn3D(item) : colorOf(item), height: fmt(heightOf(item)), material: materialOf(item) };
    for (const [k, v] of Object.entries(values)) {
      const input = field(inspector, k);
      // Never overwrite what someone is typing.
      if (switched || input !== document.activeElement) input.value = v;
    }
    shapeEditor.set(item, item.shape);
    $<HTMLButtonElement>("#save-piece").disabled = !!layout.library?.some((p) => same({ ...p, id: "" }, asPiece(item)));
    field(inspector, "floor").checked = item.layer === "floor";
    const link = $<HTMLAnchorElement>("#product");
    link.hidden = !item.url;
    if (item.url) link.href = item.url;
  }
}

let toastTimer = 0;
function toast(text: string) {
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($("#toast").hidden = true), 5000);
}

// ---------- syncing ----------
function sync() {
  if (drag || pending || !server) return;
  layout = structuredClone(server);
  draw();
}

function receive(next: Layout) {
  if (server && next.revision <= server.revision) return;
  server = next;
  sync();
  if (!framed && layout) { framed = true; fit(); }
}

function connect() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/live`);
  // A phone waking up can hold a dead connection, so an unanswered ping closes it.
  let answered = true;
  const ping = () => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!answered) return lost();
    answered = false;
    ws.send("ping");
  };
  const timer = setInterval(ping, 20_000);
  let done = false;
  const lost = () => {
    if (done) return;
    done = true;
    clearInterval(timer);
    ws.close();
    setTimeout(reconnect, 2000);
  };
  ws.onmessage = (e) => {
    answered = true;
    if (e.data !== "pong") receive(JSON.parse(e.data));
  };
  ws.onclose = lost;
}
async function reconnect() {
  const res = await fetch("/api/session").catch(() => null);
  if (res?.status === 401) location.reload(); // shows the sign-in page
  else connect();
}
connect();

type Saved = { layout: Layout; id?: string; item?: Item };

/** Saves one thing at a time, so each sees the result of the one before. */
function post(path: string, data: unknown): Promise<Saved | null> {
  pending++;
  const run = async () => {
    try {
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
      if (res.status === 401) location.reload();
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      receive(body.layout);
      return body;
    } catch (e) {
      toast(`Not saved: ${e instanceof TypeError ? "can't reach the floor plan. Check your connection." : (e as Error).message}`);
      return null;
    } finally {
      pending--;
      sync();
    }
  };
  const result = queue.then(run);
  queue = result;
  return result;
}
const send = (op: Operation) => post("/api/op", op);

const pick = (item: Item, keys: string[]): Changes => Object.fromEntries(keys.map((k) => [k, item[k as keyof Item]]));

/** Changes fields of one piece. `before` is the item as it was before the edit. */
async function change(before: Item, changes: Changes) {
  const keys = Object.keys(changes).filter((k) => !same(changes[k as keyof Changes], before[k as keyof Item]));
  if (!keys.length) return sync();
  const next = pick({ ...before, ...changes } as Item, keys);
  const old = pick(before, keys);
  const item = find(before.id);
  if (item) Object.assign(item, next);
  draw();
  if (await send({ op: "update", id: before.id, changes: next, expected: old })) {
    // An item without its own color goes back to its type's default color.
    if ("color" in old) old.color ??= colorOf(before);
    if ("shape" in old) old.shape ??= { kind: "rect" };
    if ("height" in old) old.height ??= heightOf(before);
    if ("material" in old) old.material ??= materialOf(before);
    if ("accent" in old) old.accent ??= null;
    if ("design" in old) old.design ??= null;
    if ("style" in old) old.style ??= null;
    if ("model" in old) old.model ??= null;
    undo.push([{ op: "update", id: before.id, changes: old, expected: next }]);
    draw();
  }
}

async function add(item: Omit<NewItem, "x" | "y">): Promise<boolean> {
  if (!layout) return false;
  const [mx, my] = in3D && scene ? scene.middle() : [NaN, NaN];
  const c = in3D && scene ? { x: mx, y: my } : { x: view.x + svg.clientWidth / view.scale / 2, y: view.y + svg.clientHeight / view.scale / 2 };
  const base = { rotation: 0, layer: "standing" as const, ...item };
  const place = (dx: number, dy: number) => ({
    ...base,
    x: round(Math.round(c.x + dx - item.width / 2) + item.width / 2),
    y: round(Math.round(c.y + dy - item.depth / 2) + item.depth / 2),
  });
  // Nearest free spot to the middle of the view.
  const steps = Array.from({ length: 21 }, (_, k) => (k - 10) * 12);
  const spots = steps.flatMap((dx) => steps.map((dy) => [dx, dy])).sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  const others = [...layout.furniture, ...layout.fixtures].filter((o) => o.layer === base.layer).map((o) => parts(o));
  const free = spots.find(([dx, dy]) => {
    const shape = parts(place(dx, dy));
    return !others.some((o) => collide(shape, o));
  }) ?? [0, 0];
  const saved = (await send({ op: "add", item: place(free[0], free[1]) }))?.item;
  if (!saved) return false;
  selected = saved.id;
  undo.push([{ op: "remove", id: saved.id }]);
  draw();
  return true;
}

const asPiece = ({ x: _x, y: _y, rotation: _r, ...rest }: Item): Piece => ({ ...rest, id: "" });
const savePiece = ({ id: _id, ...piece }: Piece) => send({ op: "save-piece", piece });

/** Adds a new kind of piece and keeps it in My furniture. */
async function addAndSave(item: Omit<Piece, "id">): Promise<boolean> {
  if (!(await add(item))) return false;
  await savePiece({ ...item, id: "" });
  draw();
  return true;
}

async function remove(item: Item) {
  const { id, ...rest } = item;
  if (await send({ op: "remove", id, expected: rest })) {
    undo.push([{ op: "add", item }]);
    draw();
  }
}

async function undoLast() {
  const ops = undo.pop();
  if (!ops) return;
  draw();
  for (const op of ops) if (!(await send(op))) return;
}

// ---------- floor plan editor ----------
const planner = createPlanner({
  layout: () => layout,
  scale: () => view.scale,
  redraw: draw,
  fit,
  toast,
  opened: () => { selected = null; if (in3D) void show3D(false); },
  async save(op, reverse) {
    const saved = await send(op);
    if (!saved) return null;
    undo.push(reverse(saved.id ?? ""));
    draw();
    return saved.id ?? "";
  },
});

const finishes = createFinishes($<HTMLFormElement>("#finishes"), () => layout, async (edits) => {
  const done: Operation[] = [];
  for (const e of edits) {
    if (!(await send(e.apply))) break;
    done.unshift(e.reverse);
  }
  // Undone together, even if only some of them were saved.
  if (done.length) undo.push(done);
  draw();
  return done.length === edits.length;
}, toast);

const rotate = (item: Item, by: number) => change({ ...item }, { rotation: (item.rotation + by + 360) % 360 });

// ---------- pointer ----------
const at = (e: PointerEvent): [number, number] => { const p = toPlan(e); return [p.x, p.y]; };
const idAt = (e: Event) => (e.target as Element).closest?.(".item:not(.fixture)")?.getAttribute("data-id") ?? null;

/** Moves or turns the piece being dragged. Snaps to things within `reach` inches. */
function dragTo(to: { x: number; y: number } | { rotation: number }, reach: number) {
  const item = drag && find(drag.id);
  if (!drag || !item) return;
  drag.moved = true;
  if ("rotation" in to) item.rotation = to.rotation;
  else {
    Object.assign(item, { x: round(to.x), y: round(to.y) });
    if (reach) Object.assign(item, snap(layout!, item, reach));
  }
  draw();
}

function endDrag() {
  if (!drag) return;
  const { id, start, moved } = drag;
  const item = find(id);
  drag = null;
  if (item && moved) void change(start, { x: item.x, y: item.y, rotation: item.rotation });
  else sync();
}

svg.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || drag || pan) return;
  svg.setPointerCapture(e.pointerId);
  const item = planner.active() ? undefined : find(idAt(e));
  if (item) {
    const p = toPlan(e);
    drag = { pointer: e.pointerId, id: item.id, start: { ...item }, dx: item.x - p.x, dy: item.y - p.y, moved: false };
    selected = item.id;
    draw();
  } else {
    pan = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left: view.x, top: view.y, moved: false };
  }
});

svg.addEventListener("pointermove", (e) => {
  // A second finger must not take over the first one's movement.
  if (planner.active() && !pan) planner.hover(at(e), e.altKey);
  if (e.pointerId !== (drag ?? pan)?.pointer) return;
  if (drag) {
    const item = find(drag.id);
    if (!item) return;
    const p = toPlan(e);
    // Ignore the jitter of a click.
    if (!drag.moved && Math.hypot(p.x + drag.dx - drag.start.x, p.y + drag.dy - drag.start.y) * view.scale < 3) return;
    dragTo({ x: p.x + drag.dx, y: p.y + drag.dy }, e.altKey ? 0 : 8 / view.scale);
  } else if (pan) {
    if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 3) pan.moved = true;
    view.x = pan.left - (e.clientX - pan.x) / view.scale;
    view.y = pan.top - (e.clientY - pan.y) / view.scale;
    applyView();
  }
});

svg.addEventListener("pointerup", (e) => {
  if (e.pointerId !== (drag ?? pan)?.pointer) return;
  if (drag) endDrag();
  else if (pan) {
    const { moved } = pan;
    pan = null;
    // In the floor plan editor, a tap draws and a drag still pans.
    if (!moved && planner.active()) planner.tap(at(e), e.altKey);
    else if (!moved) { selected = null; draw(); }
  }
});
svg.addEventListener("pointercancel", (e) => {
  if (e.pointerId !== (drag ?? pan)?.pointer) return;
  drag = null; pan = null; sync(); });
svg.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0015), e); }, { passive: false });
svg.addEventListener("focusin", (e) => {
  const id = idAt(e);
  if (id && id !== selected) { selected = id; draw(); }
});

// ---------- keyboard and forms ----------
addEventListener("keydown", (e) => {
  if (drag || (e.target as Element).closest("input, select, textarea")) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); void undoLast(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (planner.active()) { if (planner.key(e.key)) e.preventDefault(); return; }
  const item = find(selected);
  if (!item) return;
  const step = e.shiftKey ? 12 : 1;
  const nudge: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (nudge[e.key]) void change({ ...item }, { x: round(item.x + nudge[e.key][0]), y: round(item.y + nudge[e.key][1]) });
  else if (e.key.toLowerCase() === "r") void rotate(item, e.shiftKey ? 15 : 90);
  else if (e.key === "Delete" || e.key === "Backspace") void remove(item);
  else if (e.key === "Escape") { selected = null; draw(); }
  else return;
  e.preventDefault();
});

inspector.addEventListener("submit", (e) => e.preventDefault());
inspector.addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  const item = find(inspector.dataset.id ?? null);
  if (!item || !input.reportValidity()) return;
  const value = input.name === "floor" ? { layer: input.checked ? "floor" : "standing" }
    : { [input.name]: input.type === "number" ? input.valueAsNumber : input.value };
  void change({ ...item }, value as Changes);
});
const shapeEditor = createShapeEditor($("#item-shape"), {
  desk: () => /desk/i.test(find(selected)?.label ?? ""),
  onChange: (shape) => { const i = find(inspector.dataset.id ?? null); if (i) void change({ ...i }, { shape }); },
});
/** Finds the product's photos again from its link, or asks for one, and dresses the selected piece. */
$("#match").onclick = async () => {
  const item = find(selected);
  if (!item) return;
  const button = $<HTMLButtonElement>("#match");
  const source = { photos: [] as string[], about: "", model: null as string | null };
  let trouble = "";
  button.disabled = true;
  button.textContent = "Reading photos…";
  try {
    if (item.url) {
      const res = await fetch("/api/product", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: item.url }) }).catch(() => null);
      if (res?.ok) Object.assign(source, readProduct(await res.text(), item.url));
      if (!source.photos.length && !source.model) trouble = "The store's photos couldn't be read. Upload a photo of the product, or paste a screenshot of it here.";
    }
    const start = source.photos.length || source.model ? await guess(item, source).catch(() => null) : null;
    const chosen = await openDesigner(item, source, start, trouble);
    const now = find(item.id);
    if (!chosen || !now) return;
    await change({ ...now }, await save(chosen.look, now));
  } catch (e) {
    toast((e as Error).message);
  } finally {
    button.disabled = false;
    button.textContent = "Match design";
  }
};
$("#save-piece").onclick = async () => {
  const i = find(selected);
  if (i && (await savePiece(asPiece(i)))) { draw(); toast(`${i.label} is in My furniture.`); }
};
$("#rotate").onclick = () => { const i = find(selected); if (i) void rotate(i, 90); };
$("#remove").onclick = () => { const i = find(selected); if (i) void remove(i); };
$("#undo").onclick = () => void undoLast();
$("#zoom-in").onclick = () => (in3D ? scene?.zoom(1.25) : zoom(1.25));
$("#zoom-out").onclick = () => (in3D ? scene?.zoom(0.8) : zoom(0.8));
$("#fit").onclick = () => {
  if (!in3D) return fit();
  scene?.frame();
  showEye(false);
};

// ---------- 3D ----------
const button3D = $<HTMLButtonElement>("#view-3d");
const eyeButton = $<HTMLButtonElement>("#eye");
const showEye = (inside: boolean) => {
  eyeButton.textContent = inside ? "View from above" : "Stand inside";
  $("#help-3d").textContent = inside
    ? "Drag to look around. Tap the floor to walk there."
    : "Drag a piece to move it, or its round handle to turn it. Drag anywhere else to look around.";
};
eyeButton.onclick = () => { if (scene) showEye(scene.toggleEye()); };

button3D.onclick = () => void show3D(!in3D);
async function show3D(on: boolean) {
  if (on && !scene) {
    button3D.disabled = true;
    try {
      const { createScene } = await import("./three/scene.ts");
      scene = createScene($<HTMLCanvasElement>("#space"), {
        select: (id) => { selected = id; draw(); },
        grab(id) {
          const item = find(id);
          if (!item) return;
          selected = id;
          drag = { pointer: -1, id, start: { ...item }, dx: 0, dy: 0, moved: false };
          draw();
        },
        drag: (to, free) => dragTo(to, free ? 0 : 5),
        drop: endDrag,
      });
      showEye(false);
    } catch (e) {
      console.warn(e);
      toast(navigator.onLine ? "This browser can't show 3D. Try another one, or turn on hardware acceleration in its settings." : "3D couldn't load. Check your connection.");
      return;
    } finally {
      button3D.disabled = false;
    }
  }
  in3D = on;
  if (in3D && planner.active()) $("#plan-done").click();
  document.body.classList.toggle("in-3d", in3D);
  button3D.textContent = in3D ? "2D" : "3D";
  button3D.setAttribute("aria-label", in3D ? "Show the flat plan" : "Show in 3D");
  for (const id of ["#space", "#finishes", "#tools-3d"]) $(id).hidden = !in3D;
  scene?.show(in3D);
  draw();
}

// ---------- saved copies ----------
const copies = $<HTMLDetailsElement>("#copies");
async function listCopies() {
  const names: string[] = await fetch("/api/backups").then((r) => (r.ok ? r.json() : [])).catch(() => []);
  $("#copies ul").replaceChildren(...names.map((name) => {
    const li = document.createElement("li");
    const b = Object.assign(document.createElement("button"), { type: "button", className: "link", textContent: name === "before-restore" ? "Before the last restore" : name });
    b.onclick = async () => {
      const copy = await fetch(`/api/download?backup=${name}`).then((r) => (r.ok ? r.text() : null)).catch(() => null);
      if (copy) saveFile(`apartment-${name}.json`, copy);
      else toast("That copy couldn't be downloaded. Reload the page and try again.");
    };
    li.append(b);
    return li;
  }));
}
function saveFile(name: string, text: string) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
// Saved from this page's own copy, so it works even when the server can't be reached.
$("#download").onclick = () => { if (layout) saveFile("apartment.json", `${JSON.stringify(layout, null, 2)}\n`); };
copies.addEventListener("toggle", () => { if (copies.open) void listCopies(); });
const upload = $<HTMLInputElement>("#restore-file");
$("#restore").onclick = () => upload.click();
upload.addEventListener("change", async () => {
  const file = upload.files?.[0];
  upload.value = "";
  if (!file) return;
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return toast(`${file.name} isn't a layout file.`);
  }
  if (!confirm(`Replace the whole layout, for everyone, with ${file.name}? The current one is kept as "Before the last restore".`)) return;
  if (!(await post("/api/restore", data))) return;
  undo.length = 0;
  selected = null;
  draw();
  fit();
  void listCopies();
});

function pieceButton(p: Pick<Piece, "label" | "width" | "depth" | "design"> & { color: string }): HTMLButtonElement {
  const b = document.createElement("button");
  const chip = document.createElement("i");
  const dims = document.createElement("small");
  chip.style.background = p.color;
  if (p.design) { chip.className = "pattern"; chip.style.backgroundImage = `url("/api/design?id=${p.design.imageId}")`; }
  dims.textContent = `${fmt(p.width)} × ${fmt(p.depth)}`;
  b.append(chip, Object.assign(document.createElement("span"), { textContent: p.label }), dims);
  return b;
}

let drawnLibrary: Piece[] | undefined;
function drawLibrary() {
  const list = layout?.library ?? [];
  if (drawnLibrary && same(drawnLibrary, list)) return;
  drawnLibrary = structuredClone(list);
  $("#library").hidden = !list.length;
  $("#library ul").replaceChildren(...list.map((p) => {
    const li = document.createElement("li");
    const b = pieceButton({ ...p, color: colorOf(p) });
    const { id, ...item } = p;
    b.onclick = () => void add(item);
    const x = document.createElement("button");
    x.className = "forget";
    x.textContent = "✕";
    x.setAttribute("aria-label", `Remove ${p.label} from My furniture`);
    x.onclick = async () => {
      if (!(await send({ op: "remove-piece", id }))) return;
      undo.push([{ op: "save-piece", piece: p }]);
      draw();
    };
    li.append(b, x);
    return li;
  }));
}

$("#presets").append(...PRESETS.map((p) => {
  const b = pieceButton(p);
  const { color: _default, ...item } = p;
  b.onclick = () => void add(item);
  return b;
}));

createStoreImport(addAndSave);

const custom = $<HTMLFormElement>("#custom");
const customSize = () => ({ width: field(custom, "width").valueAsNumber || 0, depth: field(custom, "depth").valueAsNumber || 0 });
const customShape = createShapeEditor($("#custom-shape"), { desk: () => /desk/i.test(field(custom, "label").value) });
for (const name of ["width", "depth"]) field(custom, name).addEventListener("input", () => customShape.resize(customSize()));
custom.addEventListener("submit", (e) => {
  e.preventDefault();
  const label = field(custom, "label").value.trim();
  if (!label) return;
  const type = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "piece";
  const shape = customShape.get();
  void addAndSave({ type, label, layer: "standing", ...customSize(), color: field(custom, "color").value, ...(shape ? { shape } : {}) });
  custom.reset();
  customShape.set(customSize());
});

new ResizeObserver(() => applyView()).observe(svg);
