import { colors, corners, cutout, filled, flatten, materialFrom, type Cutout, type Picture } from "../core/design.ts";
import type { Pt } from "../core/geometry.ts";
import { presetFor } from "../core/product.ts";
import { isModel, MAX_MODEL, modelTurn } from "../core/model.ts";
import type { Design, Item, Material, Model, Shape } from "../core/schema.ts";
import { colorIn3D } from "../core/solid.ts";
import { KIND_NAMES, OUTLINES, optionsFor, outlineOf, partsOf, readAnswer, shapeFor, styleFrom, tidyStyle, type Kind, type Outline, type Reading, type Style } from "../core/style.ts";
import { openPicture } from "./picture.ts";
import { el } from "./render.ts";
import type { Preview } from "./three/preview.ts";

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type Subject = Pick<Item, "type" | "label" | "layer" | "width" | "depth"> & Partial<Pick<Item, "height" | "shape" | "color" | "accent" | "material" | "design" | "style" | "model">>;
type Quad = [Pt, Pt, Pt, Pt];
type Photo = { canvas: HTMLCanvasElement; small: Picture; k: number; cut: Cutout; quad: Quad; fill: number };
type Sample = { photo: Photo; quad: Quad; use: Design["use"]; inches?: number };
/** `kept` is a stored picture the piece already has. */
export type Look = { color: string; accent?: string; material?: Material; sample?: Sample; kept?: Design; style?: Style; outline?: Outline; model?: Real };
/** The product's own 3D model. `file` is there until it is stored. */
export type Real = Model & { file?: ArrayBuffer; height?: number };
/** What to look at: links to photos or uploaded files, and what the page says. */
export type Source = {
  /** A link to the product's own 3D model, which few stores have. */
  model?: string | null; photos: (string | File)[]; about: string };
/** Fields to change on a piece. Null means the piece goes without. */
export type Styled = { color: string; accent: string | null; material?: Material; design: Design | null; style: Style | null; model: Model | null; shape?: Shape; height?: number };

const SOFT = /sofa|chair|bed|rug|ottoman|stool|bench/;
const isRug = (s: Subject) => s.layer === "floor";
const pixels = (c: HTMLCanvasElement) => c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height) as Picture;

function read(canvas: HTMLCanvasElement): Photo {
  const k = Math.min(1, 640 / Math.max(canvas.width, canvas.height));
  const copy = Object.assign(document.createElement("canvas"), { width: Math.round(canvas.width * k), height: Math.round(canvas.height * k) });
  copy.getContext("2d")!.drawImage(canvas, 0, 0, copy.width, copy.height);
  const small = pixels(copy);
  const cut = cutout(small);
  const quad = corners(small, cut);
  return { canvas, small, k, cut, quad: quad.map(([x, y]) => [x / k, y / k]) as Quad, fill: filled(small, cut, quad) };
}

const kept = new Map<string | File, Promise<Photo>>();
function load(from: string | File): Promise<Photo> {
  const known = kept.get(from);
  if (known) return known;
  const loading = (async () => {
    if (typeof from !== "string") return read(await openPicture(from));
    const res = await fetch("/api/product-photo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: from }) });
    if (!res.ok) throw new Error((await res.json()).error);
    return read(await openPicture(new File([await res.blob()], "photo")));
  })();
  kept.set(from, loading);
  loading.catch(() => kept.delete(from));
  if (kept.size > 14) kept.delete(kept.keys().next().value!);
  return loading;
}

const side = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Width over height of an area in a photo. */
const aspect = (q: Quad) => (side(q[0], q[1]) + side(q[3], q[2])) / Math.max(1, side(q[0], q[3]) + side(q[1], q[2]));

/** Draws a sample the way it will be stored: straight, and turned to match the piece's longer side. */
function render(s: Sample, piece: Subject, most: number): HTMLCanvasElement {
  let ratio = piece.width / piece.depth;
  let quad = s.quad;
  if (s.use === "swatch") ratio = aspect(quad);
  else {
    const seen = aspect(quad);
    if (Math.abs(Math.log(seen / ratio)) > Math.abs(Math.log(1 / seen / ratio)) + 0.05) quad = [quad[3], quad[0], quad[1], quad[2]];
    // Leaves out the thin line of background along the edges.
    const [cx, cy] = [0, 1].map((k) => quad.reduce((n, p) => n + p[k], 0) / 4);
    quad = quad.map(([x, y]) => [cx + (x - cx) * 0.985, cy + (y - cy) * 0.985]) as Quad;
  }
  const [w, h] = ratio >= 1 ? [most, most / ratio] : [most * ratio, most];
  const flat = flatten(pixels(s.photo.canvas), quad, Math.max(8, Math.round(w)), Math.max(8, Math.round(h)));
  const out = Object.assign(document.createElement("canvas"), { width: flat.width, height: flat.height });
  out.getContext("2d")!.putImageData(new ImageData(flat.data as Uint8ClampedArray<ArrayBuffer>, flat.width, flat.height), 0, 0);
  return out;
}

function lookOf(photo: Photo, piece: Subject, about: string): Look {
  const found = colors(photo.small, photo.cut);
  const type = presetFor(piece.label)?.type ?? "";
  const material = isRug(piece) ? undefined : materialFrom(piece.label, about, SOFT.test(type) || SOFT.test(piece.label.toLowerCase()));
  const reading = isRug(piece) ? null : styleFrom({ ...piece, material }, about);
  return { color: found.main, ...(found.accent && !isRug(piece) ? { accent: found.accent } : {}), ...(material ? { material } : {}), ...reading };
}

/** Asks the photo reader how a piece is built. Throws a message people can read when it can't say. */
async function readShape(photo: Photo, piece: Subject, start: Reading): Promise<Reading> {
  const k = Math.min(1, 640 / Math.max(photo.canvas.width, photo.canvas.height));
  const small = Object.assign(document.createElement("canvas"), { width: Math.round(photo.canvas.width * k), height: Math.round(photo.canvas.height * k) });
  small.getContext("2d")!.drawImage(photo.canvas, 0, 0, small.width, small.height);
  const { kind } = start.style;
  const res = await fetch("/api/recognize", {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({ kind, name: piece.label, photo: small.toDataURL("image/jpeg", 0.8) }),
  }).catch(() => null);
  if (!res) throw new Error("The photo reader didn't answer.");
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  const read = readAnswer(kind, body.answer, start);
  // An answer that barely fits the question is worse than the words on the page.
  if (read.understood < partsOf(kind).length / 2) throw new Error("The photo reader couldn't make out the shape.");
  return { style: read.style, ...(read.outline ? { outline: read.outline } : {}) };
}
const asReading = (l: Look): Reading | null => (l.style ? { style: l.style, ...(l.outline ? { outline: l.outline } : {}) } : null);

let preview: Promise<Preview | null> | null = null;
/** The 3D code loads only when a piece is first shown. Null when this browser can't draw 3D. */
const getPreview = () => (preview ??= import("./three/preview.ts").then((m) => m.createPreview(), () => null).catch(() => null));

const pieceOf = (piece: Subject, l: Look) => {
  const shape = shapeFor(l.outline, piece.shape);
  return { type: piece.type, label: piece.label, layer: piece.layer, width: piece.width, depth: piece.depth, height: piece.height ?? l.model?.height, color: l.color, accent: l.accent, material: l.material, style: l.style, model: l.model, ...(shape ? { shape } : {}) };
};
/** Opens a 3D model file for a piece. Throws a message people can read if it can't be used. */
async function openReal(file: ArrayBuffer, piece: Subject): Promise<Real> {
  if (file.byteLength > MAX_MODEL) throw new Error("That 3D model is over 15 MB.");
  if (!isModel(new Uint8Array(file, 0, Math.min(64, file.byteLength)))) throw new Error("That isn't a .glb file.");
  if (!(await getPreview())) throw new Error("This browser can't show 3D.");
  const { id, size } = await (await import("./three/preview.ts")).openModel(file);
  const turn = modelTurn(size, piece);
  // Without a stated height, the model's own proportions say how tall it is.
  const height = Math.round(Math.min(120, Math.max(0.1, (size.height * piece.width) / (turn ? size.depth : size.width))) * 10) / 10;
  return { id, turn, file, ...(piece.height ? {} : { height }) };
}
async function storeModel(url: string, piece: Subject): Promise<Real> {
  const res = await fetch("/api/product-model", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  if (!res.ok) throw new Error((await res.json()).error);
  return openReal(await res.arrayBuffer(), piece);
}
const REAL = "This is the store's own 3D model. Check in Adjust design that its front faces you.";

/** Draws the piece a design would make. Does nothing if 3D isn't available. */
export async function drawModel(l: Look, piece: Subject, onto: HTMLCanvasElement, turn = -28): Promise<boolean> {
  const p = await getPreview();
  await p?.ready(pieceOf(piece, l));
  p?.draw(pieceOf(piece, l), onto, turn);
  return !!p;
}

/** `reading` is on its way when the photo reader is still looking at a store's photo. */
export type Guess = { look: Look; photo: Photo | null; note: string; reading?: Promise<Reading> };

/** Works out a design from the first few photos. Null if none can be opened. */
export async function guess(piece: Subject, source: Source): Promise<Guess | null> {
  const real = source.model && !isRug(piece) ? await storeModel(source.model, piece).catch(() => null) : null;
  const some = (await Promise.allSettled(source.photos.slice(0, isRug(piece) ? 5 : 3).map(load))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!some.length) return real ? { photo: null, look: { color: colorIn3D(piece), ...styleFrom(piece, source.about), model: real }, note: REAL } : null;
  if (!isRug(piece)) {
    const photo = some.find((p) => p.cut.plain && p.cut.share > 0.04 && p.cut.share < 0.92) ?? some[0];
    const look = lookOf(photo, piece, source.about);
    if (real) return { photo, look: { ...look, model: real }, note: REAL };
    const start = asReading(look);
    const reading = start && readShape(photo, piece, start);
    reading?.catch(() => {}); // whoever shows the design reports it
    return { photo, look, note: "", ...(reading ? { reading } : {}) };
  }
  const want = Math.log(Math.max(piece.width, piece.depth) / Math.min(piece.width, piece.depth));
  const off = (p: Photo) => Math.abs(Math.abs(Math.log(aspect(p.quad))) - want);
  const flat = some.filter((p) => p.cut.plain && p.fill > (want < 0.05 ? 0.74 : 0.9) && off(p) < 0.35).sort((a, b) => off(a) - off(b) - (a.fill - b.fill))[0];
  const photo = flat ?? some[0];
  const look = lookOf(photo, piece, source.about);
  if (flat) look.sample = { photo, quad: photo.quad, use: "whole" };
  return { photo, look, note: flat ? "" : "No photo shows the whole rug from above. Press Adjust design to mark its corners." };
}

/** Draws a small picture of a design: the rug's pattern, or the photo it came from. */
export function thumbnail(g: Guess, piece: Subject, most = 180): HTMLCanvasElement {
  if (g.look.sample) return render(g.look.sample, piece, most);
  if (!g.photo) return document.createElement("canvas");
  const { canvas } = g.photo;
  const k = most / Math.max(canvas.width, canvas.height);
  const out = Object.assign(document.createElement("canvas"), { width: Math.round(canvas.width * k), height: Math.round(canvas.height * k) });
  out.getContext("2d")!.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

const shapeChange = (l: Look, piece: Subject): { shape?: Shape } => {
  const shape = shapeFor(l.outline, piece.shape);
  return l.outline && shape && l.outline !== outlineOf(piece.shape) ? { shape } : {};
};

/** Puts a reading into a design, leaving alone what someone has already chosen. */
export function applyReading(look: Look, r: Reading, chosen: Set<string> = new Set()) {
  if (chosen.has("kind") || look.style?.kind !== r.style.kind) return;
  look.style = tidyStyle({ ...r.style, ...Object.fromEntries(Object.entries(look.style).filter(([k]) => chosen.has(k))) } as Style);
  if (r.outline && !chosen.has("outline")) look.outline = r.outline;
}
export const READ = "The shape was read from the photo. Check it against the product.";
export const guessed = (e: unknown) => `${(e as Error).message} The shape is a guess from the product's name and description, so check it.`;

/** Stores the picture, if the design has one, and returns the fields for the piece. */
export async function save(look: Look, piece: Subject): Promise<Styled> {
  let design: Design | null = look.kept ?? null;
  if (look.sample) {
    const picture = render(look.sample, piece, look.sample.use === "whole" ? 1024 : 512);
    let blob: Blob | null = null;
    for (let quality = 0.88; quality > 0.3 && !(blob && blob.size <= 350_000); quality -= 0.12) blob = await new Promise((r) => picture.toBlob(r, "image/jpeg", quality));
    if (!blob) throw new Error("The picture couldn't be saved.");
    const res = await fetch("/api/design", { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob });
    if (!res.ok) throw new Error("The picture couldn't be saved.");
    design = { imageId: (await res.json()).id, use: look.sample.use, ...(look.sample.inches ? { inches: look.sample.inches } : {}) };
  }
  let model: Model | null = null;
  if (look.model) {
    let { id } = look.model;
    if (look.model.file) {
      const res = await fetch("/api/model", { method: "POST", headers: { "content-type": "model/gltf-binary" }, body: look.model.file });
      if (!res.ok) throw new Error("The 3D model couldn't be saved.");
      const from = id;
      ({ id } = await res.json());
      (await import("./three/preview.ts")).renameModel(from, id);
      // So saving again, after a hiccup, doesn't store it twice.
      Object.assign(look.model, { id, file: undefined });
    }
    model = { id, ...(look.model.turn ? { turn: look.model.turn } : {}) };
  }
  const height = !piece.height && model && look.model?.height ? { height: look.model.height } : {};
  return { model, ...height, color: look.color, accent: look.accent ?? null, ...(look.material ? { material: look.material } : {}), design, style: look.style ?? null, ...shapeChange(look, piece) };
}

/** The screen for choosing a photo, colors and pattern. Resolves with null if it is closed without a choice. */
export async function openDesigner(piece: Subject, source: Source, start: Guess | null, trouble = ""): Promise<Guess | null> {
  const dialog = $<HTMLDialogElement>("#designer");
  const form = $<HTMLFormElement>("#designer form");
  const stage = $("#design-stage");
  const strip = $("#design-photos");
  const say = (text: string) => { $("#design-note").textContent = text; $("#design-note").hidden = !text; };
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const rug = isRug(piece);
  const photos = [...source.photos];
  const events = new AbortController();
  const on = { signal: events.signal };
  let photo = start?.photo ?? null;
  let look: Look = start ? { ...start.look } : {
    color: colorIn3D(piece), accent: piece.accent, material: piece.material, kept: piece.design, model: piece.model,
    ...(piece.style ? { style: piece.style, outline: outlineOf(piece.shape) } : rug ? {} : styleFrom(piece)),
  };
  let turn = -28;
  let openPart = "";
  const chosenParts = new Set<string>();
  let picking: "color" | "accent" | null = null;
  let pickedFrom: HTMLElement | null = null;

  $("#designer h2").textContent = `Design of ${piece.label || "this piece"}`;
  $("#design-material").hidden = rug;
  $("#design-pattern-name").textContent = rug ? "Show the rug's pattern" : "Use a sample of its surface";

  // ---------- the photo, with handles around the chosen area ----------
  const sampleSize = (q: Quad) => {
    const { cut, small, k } = photo!;
    const columns = Array.from({ length: small.width }, (_, x) => x).filter((x) => { for (let y = 0; y < small.height; y += 3) if (cut.mask[y * small.width + x]) return true; return false; });
    const across = cut.plain ? (columns.at(-1)! - columns[0]) / k : photo!.canvas.width * 0.7;
    return Math.max(1, Math.round((side(q[0], q[1]) / across) * piece.width * 2) / 2);
  };
  function drawPreview() {
    const host = $("#design-preview");
    if (look.sample) {
      const picture = render(look.sample, piece, 220);
      if (look.sample.use === "swatch") {
        const tiled = Object.assign(document.createElement("canvas"), { width: 220, height: 120 });
        const g = tiled.getContext("2d")!;
        const w = 60;
        const h = (w * picture.height) / picture.width;
        for (let y = 0; y < 120; y += h) for (let x = 0; x < 220; x += w) g.drawImage(picture, x, y, w, h);
        host.replaceChildren(tiled);
      } else host.replaceChildren(picture);
    }
    host.hidden = !look.sample;
  }
  function drawArea() {
    stage.querySelectorAll("svg, .handle").forEach((e) => e.remove());
    if (!photo || !look.sample) return;
    const { width, height } = photo.canvas;
    const sample = look.sample;
    const overlay = el("svg", { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: "none" });
    const area = el("polygon", { points: sample.quad.join(" ") });
    overlay.append(area);
    stage.append(overlay);
    const names = ["Top left", "Top right", "Bottom right", "Bottom left"];
    const which = rug ? [0, 1, 2, 3] : [0, 2];
    const handles = which.map((n) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "handle" });
      b.setAttribute("aria-label", `${names[n]} corner. Use the arrow keys to move it.`);
      const put = () => { const [x, y] = sample.quad[n]; b.style.left = `${(x / width) * 100}%`; b.style.top = `${(y / height) * 100}%`; };
      const move = (x: number, y: number) => {
        const p: Pt = [Math.min(width, Math.max(0, x)), Math.min(height, Math.max(0, y))];
        if (rug) sample.quad[n] = p;
        else {
          const [a, c] = n === 0 ? [p, sample.quad[2]] : [sample.quad[0], p];
          if (c[0] - a[0] < 12 || c[1] - a[1] < 12) return;
          sample.quad = [a, [c[0], a[1]], c, [a[0], c[1]]];
          sample.inches = sampleSize(sample.quad);
          input("inches").value = String(sample.inches);
        }
        area.setAttribute("points", sample.quad.join(" "));
        put();
      };
      b.onpointerdown = (e) => { e.preventDefault(); b.focus(); b.setPointerCapture(e.pointerId); };
      b.onpointermove = (e) => {
        if (!b.hasPointerCapture(e.pointerId)) return;
        const r = stage.getBoundingClientRect();
        move(((e.clientX - r.left) / r.width) * width, ((e.clientY - r.top) / r.height) * height);
      };
      b.onpointerup = b.onpointercancel = () => drawPreview();
      b.onkeydown = (e) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!step) return;
        e.preventDefault();
        const by = width / (e.shiftKey ? 30 : 200);
        move(sample.quad[n][0] + step[0] * by, sample.quad[n][1] + step[1] * by);
        drawPreview();
      };
      put();
      return b;
    });
    stage.append(...handles);
  }
  function drawForm() {
    input("color").value = look.color;
    input("accent").value = look.accent ?? "#4a3728";
    input("has-accent").checked = !!look.accent;
    input("material").value = look.material ?? "";
    input("pattern").checked = !!(look.sample || look.kept);
    input("pattern").disabled = !photo && !look.kept;
    $("#design-inches").hidden = look.sample?.use !== "swatch";
    input("inches").value = String(look.sample?.inches ?? "");
    $("#design-accent").hidden = rug;
    for (const b of form.querySelectorAll<HTMLButtonElement>("[data-pick]")) {
      b.disabled = !photo;
      b.setAttribute("aria-pressed", String(picking === b.dataset.pick));
    }
    stage.classList.toggle("picking", !!picking);
  }
  // ---------- the shape ----------
  const model = $<HTMLCanvasElement>("#design-model");
  let drawing = false;
  let again = false;
  async function drawPiece() {
    if (rug) return;
    if (drawing) { again = true; return; }
    drawing = true;
    const ok = await drawModel(look, piece, model, turn);
    model.hidden = $("#design-spin").hidden = !ok;
    drawing = false;
    if (again) { again = false; void drawPiece(); }
  }
  function drawParts() {
    const host = $("#design-parts");
    const kind = $<HTMLSelectElement>("#design-kind select");
    kind.replaceChildren(...Object.entries(KIND_NAMES).map(([k, name]) => new Option(name, k)), new Option("Something else", ""));
    kind.value = look.style?.kind ?? "";
    $("#design-real").hidden = !look.model;
    $("#design-kind").hidden = !!look.model;
    if (!look.style || look.model) return host.replaceChildren();
    const { style } = look;
    const outline = outlineOf(piece.shape) !== undefined && (style.kind === "seat" || style.kind === "table");
    const parts: [string, { name: string; options: Record<string, string> }][] = [...(outline ? [["outline", { name: "Seen from above", options: style.kind === "table" ? { rect: OUTLINES.rect, round: OUTLINES.round } : OUTLINES }] as [string, { name: string; options: Record<string, string> }]] : []), ...partsOf(style.kind).map(([k, p]): [string, { name: string; options: Record<string, string> }] => [k, { name: p.name, options: optionsFor(style, k) }])];
    host.replaceChildren(...parts.map(([key, part]) => {
      const now = key === "outline" ? (look.outline ?? "rect") : (style as Record<string, string>)[key];
      const row = document.createElement("div");
      const head = Object.assign(document.createElement("button"), { type: "button", className: "part" });
      head.append(Object.assign(document.createElement("span"), { textContent: part.name }), Object.assign(document.createElement("b"), { textContent: part.options[now] ?? "" }));
      head.setAttribute("aria-expanded", String(openPart === key));
      head.onclick = () => { openPart = openPart === key ? "" : key; drawParts(); };
      row.append(head);
      if (openPart !== key) return row;
      const grid = Object.assign(document.createElement("div"), { className: "options" });
      row.append(grid);
      for (const [value, name] of Object.entries(part.options)) {
        const next: Look = key === "outline" ? { ...look, outline: value as Outline } : { ...look, style: { ...style, [key]: value } as Style };
        // Some choices need others to change with them, such as a wrapped back on a rounded outline.
        if (next.style) next.style = tidyStyle(next.style);
        const b = Object.assign(document.createElement("button"), { type: "button", title: name });
        const picture = Object.assign(document.createElement("canvas"), { width: 144, height: 112 });
        b.append(picture, Object.assign(document.createElement("span"), { textContent: name }));
        b.setAttribute("aria-pressed", String(value === now));
        b.onclick = () => {
          look = next;
          chosenParts.add(key);
          drawParts();
          void drawPiece();
        };
        void drawModel(next, piece, picture).then((ok) => { if (!ok) picture.remove(); });
        grid.append(b);
      }
      return row;
    }));
  }
  /** Fills in what the photo reader saw, once it answers. */
  async function follow(reading: Promise<Reading>, forPhoto: Photo | null) {
    say("Working out its shape from the photo…");
    const button = $<HTMLButtonElement>("#design-read");
    button.disabled = true;
    try {
      const r = await reading;
      if (!dialog.open || photo !== forPhoto) return;
      applyReading(look, r, chosenParts);
      say(READ);
      drawParts();
      void drawPiece();
    } catch (e) {
      if (dialog.open && photo === forPhoto) say(guessed(e));
    } finally {
      button.disabled = false;
    }
  }
  $("#design-read").addEventListener("click", () => {
    const now = asReading(look);
    if (!photo || !now) return;
    chosenParts.clear();
    void follow(readShape(photo, piece, now), photo);
  }, on);
  $("#design-kind select").addEventListener("change", (e) => {
    e.stopPropagation();
    const kind = (e.target as HTMLSelectElement).value as Kind | "";
    chosenParts.add("kind");
    openPart = "";
    const next = kind ? styleFrom({ ...piece, material: look.material }, source.about, kind) : null;
    look = { ...look, style: next?.style, outline: next?.outline ?? look.outline };
    // The reader was asked about something else, so it may be asked again.
    chosenParts.clear();
    draw();
  }, on);
  let spin: { pointer: number; x: number; turn: number } | null = null;
  model.addEventListener("pointerdown", (e) => { spin = { pointer: e.pointerId, x: e.clientX, turn }; model.setPointerCapture(e.pointerId); }, on);
  model.addEventListener("pointermove", (e) => { if (spin?.pointer === e.pointerId) { turn = spin.turn - (e.clientX - spin.x) * 0.7; void drawPiece(); } }, on);
  for (const type of ["pointerup", "pointercancel"] as const) model.addEventListener(type, () => { spin = null; }, on);

  function draw() {
    stage.querySelector("canvas")?.remove();
    stage.hidden = !photo;
    if (photo) stage.prepend(photo.canvas);
    drawArea();
    drawForm();
    drawPreview();
    $("#design-shape").hidden = rug;
    if (rug) return;
    $<HTMLButtonElement>("#design-read").hidden = !photo || !look.style || !!look.model;
    drawParts();
    void drawPiece();
  }
  const area = (): Sample => {
    if (rug) return { photo: photo!, quad: photo!.quad.map((p) => [...p]) as Quad, use: "whole" };
    // Starts as a small square in the middle of the product.
    const cx = photo!.quad.reduce((n, p) => n + p[0], 0) / 4;
    const cy = photo!.quad.reduce((n, p) => n + p[1], 0) / 4;
    const r = Math.min(photo!.canvas.width, photo!.canvas.height) * 0.07;
    const quad: Quad = [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]];
    return { photo: photo!, quad, use: "swatch", inches: sampleSize(quad) };
  };

  // ---------- photos ----------
  let latest = 0;
  async function choose(from: string | File) {
    const turn = ++latest;
    say("Opening the photo…");
    try {
      const next = await load(from);
      if (turn !== latest || !dialog.open) return;
      photo = next;
      const { material, style, outline, model } = look;
      look = { ...lookOf(next, piece, source.about), ...(material ? { material } : {}), ...(style ? { style, outline } : {}), ...(model ? { model } : {}) };
      if (rug) look.sample = area();
      say(rug ? (next.fill > 0.74 ? "Check that the outline follows the rug. Drag its corners if not." : "Drag the four corners onto the rug's corners.") : "");
      for (const b of strip.children) b.setAttribute("aria-pressed", String((b as HTMLElement).dataset.n === String(photos.indexOf(from))));
      draw();
    } catch (e) {
      if (turn === latest) say(`${(e as Error).message} You can upload a photo or paste a screenshot of it.`);
    }
  }
  const drawStrip = () => {
    strip.replaceChildren(...photos.map((from, n) => {
      const b = Object.assign(document.createElement("button"), { type: "button" });
      b.dataset.n = String(n);
      b.setAttribute("aria-label", `Photo ${n + 1}`);
      b.setAttribute("aria-pressed", "false");
      b.onclick = () => void choose(from);
      void load(from).then((p) => {
        const k = 112 / Math.max(p.canvas.width, p.canvas.height);
        const c = Object.assign(document.createElement("canvas"), { width: p.canvas.width * k, height: p.canvas.height * k });
        c.getContext("2d")!.drawImage(p.canvas, 0, 0, c.width, c.height);
        b.replaceChildren(c);
        if (p === photo) b.setAttribute("aria-pressed", "true");
      }, () => b.remove());
      return b;
    }));
  };
  const addFile = (file: File) => { photos.unshift(file); drawStrip(); void choose(file); };

  const file = $<HTMLInputElement>("#design-file");
  $("#design-upload").addEventListener("click", () => file.click(), on);
  file.addEventListener("change", () => { const f = file.files?.[0]; file.value = ""; if (f) addFile(f); }, on);
  addEventListener("paste", (e) => {
    const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
    if (f) { e.preventDefault(); addFile(f); }
  }, on);

  // ---------- a 3D model file ----------
  const modelFile = $<HTMLInputElement>("#design-model-file");
  $("#design-model-upload").hidden = rug;
  $("#design-model-upload").addEventListener("click", () => modelFile.click(), on);
  modelFile.addEventListener("change", async () => {
    const f = modelFile.files?.[0];
    modelFile.value = "";
    if (!f) return;
    say("Opening the 3D model…");
    try {
      if (f.size > MAX_MODEL) throw new Error("That 3D model is over 15 MB.");
      const real = await openReal(await f.arrayBuffer(), piece);
      if (!dialog.open) return;
      look = { ...look, model: real };
      say("Check that its front faces you. Turn it if not.");
      turn = 0;
      draw();
    } catch (e) {
      if (dialog.open) say((e as Error).message);
    }
  }, on);
  $("#design-turn").addEventListener("click", () => {
    if (!look.model) return;
    look.model = { ...look.model, turn: (((look.model.turn ?? 0) + 90) % 360) as Model["turn"] };
    void drawPiece();
  }, on);
  $("#design-build").addEventListener("click", () => { look = { ...look, model: undefined, ...(look.style ? {} : styleFrom(piece, source.about)) }; say(""); draw(); }, on);

  // ---------- choices ----------
  form.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "color") look.color = t.value;
    if (t.name === "accent") { look.accent = t.value; input("has-accent").checked = true; }
    if (t.name === "has-accent") look.accent = t.checked ? input("accent").value : undefined;
    if (t.name === "material") look.material = (t.value || undefined) as Material | undefined;
    if (t.name === "inches" && look.sample && t.valueAsNumber > 0) look.sample.inches = t.valueAsNumber;
    if (t.name === "pattern") {
      look.kept = undefined;
      look.sample = t.checked && photo ? area() : undefined;
      say(look.sample ? (rug ? "Drag the four corners onto the rug's corners." : "Drag the square over a flat, evenly lit part of its fabric or wood.") : "");
      return draw();
    }
    if (t.name !== "inches") void drawPiece();
  }, on);
  form.addEventListener("click", (e) => {
    const pick = (e.target as HTMLElement).dataset?.pick as "color" | "accent" | undefined;
    if (!pick) return;
    picking = picking === pick ? null : pick;
    say(picking ? "Tap the photo where that color is." : "");
    // On a phone the photo is far above the colors.
    if (picking) { pickedFrom = e.target as HTMLElement; stage.scrollIntoView({ block: "nearest" }); }
    drawForm();
  }, on);
  stage.addEventListener("click", (e) => {
    if (!picking || !photo || (e.target as Element).closest(".handle")) return;
    const r = stage.getBoundingClientRect();
    const { width, height } = photo.canvas;
    const [x, y] = [((e.clientX - r.left) / r.width) * width, ((e.clientY - r.top) / r.height) * height];
    const n = Math.max(3, Math.round(width / 90));
    const { data } = photo.canvas.getContext("2d")!.getImageData(Math.max(0, Math.min(width - n, x - n / 2)), Math.max(0, Math.min(height - n, y - n / 2)), n, n);
    const sum = [0, 0, 0];
    data.forEach((v, k) => { if (k % 4 < 3) sum[k % 4] += v; });
    look[picking] = `#${sum.map((v) => Math.round(v / (n * n)).toString(16).padStart(2, "0")).join("")}`;
    picking = null;
    pickedFrom?.scrollIntoView({ block: "nearest" });
    say("");
    drawForm();
    void drawPiece();
  }, on);

  drawStrip();
  draw();
  say(trouble || start?.note || (photos.length ? "" : "Upload a photo of the product, or paste a screenshot of it here."));
  dialog.showModal();
  if (start?.reading) void follow(start.reading, photo);
  if (!photo && photos.length) void choose(photos[0]);
  else if (rug && photo && !look.sample) { look.sample = area(); draw(); }

  return new Promise((done) => {
    let chosen = false;
    $("#design-use").addEventListener("click", () => { chosen = true; dialog.close(); }, on);
    $("#design-cancel").addEventListener("click", () => dialog.close(), on);
    dialog.addEventListener("close", () => {
      events.abort();
      latest++;
      stage.replaceChildren();
      strip.replaceChildren();
      done(chosen ? { look, photo, note: "" } : null);
    }, on);
  });
}
