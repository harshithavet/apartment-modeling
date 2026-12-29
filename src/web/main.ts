import { bounds, corners, overlaps, warnings } from "../core/geometry.ts";
import { colorOf, PRESETS } from "../core/presets.ts";
import type { Item, Layout, Operation } from "../core/schema.ts";
import { round, snap } from "./drag.ts";
import { fmt, renderItems, renderStructure } from "./render.ts";

type State = { seq: number; layout: Layout | null; error: string | null };
type Changes = Partial<Omit<Item, "id">>;
type NewItem = Extract<Operation, { op: "add" }>["item"];

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const svg = $<SVGSVGElement>("#plan");
const inspector = $<HTMLFormElement>("#inspector");
const field = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

let server: State = { seq: -1, layout: null, error: null };
/** What is on screen: the server's layout plus any edit still in progress. */
let layout: Layout | null = null;
let selected: string | null = null;
let drag: { pointer: number; id: string; start: Item; dx: number; dy: number; moved: boolean } | null = null;
let pan: { pointer: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null;
let pending = 0;
let queue: Promise<unknown> = Promise.resolve();
const undo: Operation[] = [];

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
  renderStructure($("#structure"), layout);
  renderItems($("#items"), layout, selected, found);

  $("#name").textContent = layout.name;
  $("#count").textContent = layout.furniture.length === 1 ? "1 piece" : `${layout.furniture.length} pieces`;
  $("#empty").hidden = layout.furniture.length + layout.rooms.length + layout.walls.length > 0;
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
  $("#hint").hidden = !!item;
  if (item) {
    const switched = inspector.dataset.id !== item.id;
    inspector.dataset.id = item.id;
    const values = { label: item.label, width: fmt(item.width), depth: fmt(item.depth), x: fmt(item.x), y: fmt(item.y), rotation: fmt(item.rotation), color: colorOf(item) };
    for (const [k, v] of Object.entries(values)) {
      const input = field(inspector, k);
      // Never overwrite what someone is typing.
      if (switched || input !== document.activeElement) input.value = v;
    }
    field(inspector, "floor").checked = item.layer === "floor";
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
  if (drag || pending || !server.layout) return;
  layout = structuredClone(server.layout);
  draw();
}

function receive(next: State) {
  if (next.seq <= server.seq) return;
  server = next;
  $("#file-error").hidden = !next.error;
  $("#file-error").textContent = next.error;
  sync();
  if (!framed && layout) { framed = true; fit(); }
}

function connect() {
  const events = new EventSource("/api/events");
  events.onopen = () => (server.seq = -1); // a restarted server counts from zero again
  events.onmessage = (e) => receive(JSON.parse(e.data));
  events.onerror = () => {
    // The browser retries dropped connections itself, but gives up after an error response.
    if (events.readyState === EventSource.CLOSED) setTimeout(reconnect, 3000);
  };
}
async function reconnect() {
  const res = await fetch("/api/session").catch(() => null);
  if (res?.status === 401) location.reload(); // shows the sign-in page
  else connect();
}
connect();

/** Sends operations one at a time, so each sees the result of the one before. */
function send(op: Operation): Promise<Item | null> {
  pending++;
  const run = async () => {
    try {
      const res = await fetch("/api/op", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(op) });
      if (res.status === 401) location.reload();
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      receive(body.state);
      return body.item as Item;
    } catch (e) {
      toast(`Not saved: ${e instanceof TypeError ? "can't reach the floor plan server" : (e as Error).message}`);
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

const pick = (item: Item, keys: string[]): Changes => Object.fromEntries(keys.map((k) => [k, item[k as keyof Item]]));

/** Changes fields of one piece. `before` is the item as it was before the edit. */
async function change(before: Item, changes: Changes) {
  const keys = Object.keys(changes).filter((k) => changes[k as keyof Changes] !== before[k as keyof Item]);
  if (!keys.length) return sync();
  const next = pick({ ...before, ...changes }, keys);
  const old = pick(before, keys);
  const item = find(before.id);
  if (item) Object.assign(item, next);
  draw();
  if (await send({ op: "update", id: before.id, changes: next, expected: old })) {
    // An item without its own color goes back to its type's default color.
    if ("color" in old) old.color ??= colorOf(before);
    undo.push({ op: "update", id: before.id, changes: old, expected: next });
    draw();
  }
}

async function add(item: Omit<NewItem, "x" | "y">) {
  if (!layout) return;
  const c = { x: view.x + svg.clientWidth / view.scale / 2, y: view.y + svg.clientHeight / view.scale / 2 };
  const base = { rotation: 0, layer: "standing" as const, ...item };
  const place = (dx: number, dy: number) => ({
    ...base,
    x: round(Math.round(c.x + dx - item.width / 2) + item.width / 2),
    y: round(Math.round(c.y + dy - item.depth / 2) + item.depth / 2),
  });
  // Nearest free spot to the middle of the view.
  const steps = Array.from({ length: 21 }, (_, k) => (k - 10) * 12);
  const spots = steps.flatMap((dx) => steps.map((dy) => [dx, dy])).sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  const others = [...layout.furniture, ...layout.fixtures].filter((o) => o.layer === base.layer).map((o) => corners(o));
  const free = spots.find(([dx, dy]) => {
    const shape = corners(place(dx, dy));
    return !others.some((o) => overlaps(shape, o));
  }) ?? [0, 0];
  const saved = await send({ op: "add", item: place(free[0], free[1]) });
  if (!saved) return;
  selected = saved.id;
  undo.push({ op: "remove", id: saved.id });
  draw();
}

async function remove(item: Item) {
  const { id, ...rest } = item;
  if (await send({ op: "remove", id, expected: rest })) {
    undo.push({ op: "add", item });
    draw();
  }
}

async function undoLast() {
  const op = undo.pop();
  if (!op) return;
  draw();
  await send(op);
}

const rotate = (item: Item, by: number) => change({ ...item }, { rotation: (item.rotation + by + 360) % 360 });

// ---------- pointer ----------
const idAt = (e: Event) => (e.target as Element).closest?.(".item:not(.fixture)")?.getAttribute("data-id") ?? null;

svg.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || drag || pan) return;
  svg.setPointerCapture(e.pointerId);
  const item = find(idAt(e));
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
  if (e.pointerId !== (drag ?? pan)?.pointer) return;
  if (drag) {
    const item = find(drag.id);
    if (!item) return;
    const p = toPlan(e);
    const x = round(p.x + drag.dx);
    const y = round(p.y + drag.dy);
    // Ignore the jitter of a click.
    if (!drag.moved && Math.hypot(x - drag.start.x, y - drag.start.y) * view.scale < 3) return;
    drag.moved = true;
    Object.assign(item, { x, y });
    if (!e.altKey) Object.assign(item, snap(layout!, item, 8 / view.scale));
    draw();
  } else if (pan) {
    if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 3) pan.moved = true;
    view.x = pan.left - (e.clientX - pan.x) / view.scale;
    view.y = pan.top - (e.clientY - pan.y) / view.scale;
    applyView();
  }
});

svg.addEventListener("pointerup", (e) => {
  if (e.pointerId !== (drag ?? pan)?.pointer) return;
  if (drag) {
    const { id, start, moved } = drag;
    const item = find(id);
    drag = null;
    if (item && moved) void change(start, { x: item.x, y: item.y });
    else sync();
  } else if (pan) {
    if (!pan.moved) { selected = null; draw(); }
    pan = null;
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
  if (drag || (e.target as Element).closest("input")) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); void undoLast(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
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
$("#rotate").onclick = () => { const i = find(selected); if (i) void rotate(i, 90); };
$("#remove").onclick = () => { const i = find(selected); if (i) void remove(i); };
$("#undo").onclick = () => void undoLast();
$("#zoom-in").onclick = () => zoom(1.25);
$("#zoom-out").onclick = () => zoom(0.8);
$("#fit").onclick = fit;

$("#presets").append(...PRESETS.map((p) => {
  const b = document.createElement("button");
  const chip = document.createElement("i");
  const dims = document.createElement("small");
  chip.style.background = p.color;
  dims.textContent = `${p.width} × ${p.depth}`;
  b.append(chip, p.label, dims);
  const { color: _default, ...item } = p;
  b.onclick = () => void add(item);
  return b;
}));

const custom = $<HTMLFormElement>("#custom");
custom.addEventListener("submit", (e) => {
  e.preventDefault();
  const label = field(custom, "label").value.trim();
  if (!label) return;
  const type = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "piece";
  void add({ type, label, width: field(custom, "width").valueAsNumber, depth: field(custom, "depth").valueAsNumber, color: field(custom, "color").value });
  custom.reset();
});

new ResizeObserver(() => applyView()).observe(svg);
