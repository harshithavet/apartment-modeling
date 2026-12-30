import { colors, corners, cutout, filled, flatten, materialFrom, type Cutout, type Picture } from "../core/design.ts";
import type { Pt } from "../core/geometry.ts";
import { presetFor } from "../core/product.ts";
import type { Design, Item, Material } from "../core/schema.ts";
import { openPicture } from "./picture.ts";
import { el } from "./render.ts";

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type Subject = Pick<Item, "label" | "layer" | "width" | "depth">;
type Quad = [Pt, Pt, Pt, Pt];
type Photo = { canvas: HTMLCanvasElement; small: Picture; k: number; cut: Cutout; quad: Quad; fill: number };
type Sample = { photo: Photo; quad: Quad; use: Design["use"]; inches?: number };
export type Look = { color: string; accent?: string; material?: Material; sample?: Sample };
/** What to look at: links to photos or uploaded files, and what the page says. */
export type Source = { photos: (string | File)[]; about: string };
/** Fields to change on a piece. Null means the piece goes without. */
export type Styled = { color: string; accent: string | null; material?: Material; design: Design | null };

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
  return { color: found.main, ...(found.accent && !isRug(piece) ? { accent: found.accent } : {}), ...(material ? { material } : {}) };
}

export type Guess = { look: Look; photo: Photo; note: string };

/** Works out a design from the first few photos. Null if none can be opened. */
export async function guess(piece: Subject, source: Source): Promise<Guess | null> {
  const some = (await Promise.allSettled(source.photos.slice(0, isRug(piece) ? 5 : 3).map(load))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!some.length) return null;
  if (!isRug(piece)) {
    const photo = some.find((p) => p.cut.plain && p.cut.share > 0.04 && p.cut.share < 0.92) ?? some[0];
    return { photo, look: lookOf(photo, piece, source.about), note: "" };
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
  const { canvas } = g.photo;
  const k = most / Math.max(canvas.width, canvas.height);
  const out = Object.assign(document.createElement("canvas"), { width: Math.round(canvas.width * k), height: Math.round(canvas.height * k) });
  out.getContext("2d")!.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

/** Stores the picture, if the design has one, and returns the fields for the piece. */
export async function save(look: Look, piece: Subject): Promise<Styled> {
  let design: Design | null = null;
  if (look.sample) {
    const picture = render(look.sample, piece, look.sample.use === "whole" ? 1024 : 512);
    let blob: Blob | null = null;
    for (let quality = 0.88; quality > 0.3 && !(blob && blob.size <= 350_000); quality -= 0.12) blob = await new Promise((r) => picture.toBlob(r, "image/jpeg", quality));
    if (!blob) throw new Error("The picture couldn't be saved.");
    const res = await fetch("/api/design", { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob });
    if (!res.ok) throw new Error("The picture couldn't be saved.");
    design = { imageId: (await res.json()).id, use: look.sample.use, ...(look.sample.inches ? { inches: look.sample.inches } : {}) };
  }
  return { color: look.color, accent: look.accent ?? null, ...(look.material ? { material: look.material } : {}), design };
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
  let look: Look = start ? { ...start.look } : { color: "#b9b4ac" };
  let picking: "color" | "accent" | null = null;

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
    input("pattern").checked = !!look.sample;
    input("pattern").disabled = !photo;
    $("#design-inches").hidden = look.sample?.use !== "swatch";
    input("inches").value = String(look.sample?.inches ?? "");
    $("#design-accent").hidden = rug;
    for (const b of form.querySelectorAll<HTMLButtonElement>("[data-pick]")) {
      b.disabled = !photo;
      b.setAttribute("aria-pressed", String(picking === b.dataset.pick));
    }
    stage.classList.toggle("picking", !!picking);
  }
  function draw() {
    stage.querySelector("canvas")?.remove();
    stage.hidden = !photo;
    if (photo) stage.prepend(photo.canvas);
    drawArea();
    drawForm();
    drawPreview();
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
      const material = look.material;
      look = { ...lookOf(next, piece, source.about), ...(material ? { material } : {}) };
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

  // ---------- choices ----------
  form.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "color") look.color = t.value;
    if (t.name === "accent") { look.accent = t.value; input("has-accent").checked = true; }
    if (t.name === "has-accent") look.accent = t.checked ? input("accent").value : undefined;
    if (t.name === "material") look.material = (t.value || undefined) as Material | undefined;
    if (t.name === "inches" && look.sample && t.valueAsNumber > 0) look.sample.inches = t.valueAsNumber;
    if (t.name === "pattern") {
      look.sample = t.checked && photo ? area() : undefined;
      say(t.checked ? (rug ? "Drag the four corners onto the rug's corners." : "Drag the square over a flat, evenly lit part of its fabric or wood.") : "");
      draw();
    }
  }, on);
  form.addEventListener("click", (e) => {
    const pick = (e.target as HTMLElement).dataset?.pick as "color" | "accent" | undefined;
    if (!pick) return;
    picking = picking === pick ? null : pick;
    say(picking ? "Tap the photo where that color is." : "");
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
    say("");
    drawForm();
  }, on);

  drawStrip();
  draw();
  say(trouble || start?.note || (photos.length ? "" : "Upload a photo of the product, or paste a screenshot of it here."));
  dialog.showModal();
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
      done(chosen && photo ? { look, photo, note: "" } : null);
    }, on);
  });
}
