import { bounds, doorSwing, wallCorners, wallPieces, wallSlab, type Pt, type Warning } from "../core/geometry.ts";
import { colorOf } from "../core/presets.ts";
import type { Item, Layout } from "../core/schema.ts";

type Attrs = Record<string, string | number>;

export function el(tag: string, attrs: Attrs, text?: string): SVGElement {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

export const poly = (points: Pt[], cls: string) => el("polygon", { points: points.join(" "), class: cls });
export const fmt = (n: number) => String(Math.round(n * 100) / 100);

function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? "#14203a" : "#ffffff";
}

function drawItem(i: Item, cls: string): SVGElement {
  const fill = colorOf(i);
  const dims = `${fmt(i.width)} × ${fmt(i.depth)} in`;
  const g = el("g", { class: `item ${cls}`, "data-id": i.id });
  if (!cls.includes("fixture")) {
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", `${i.label}, ${dims}`);
  }
  g.append(el("title", {}, `${i.label}, ${dims}`));

  const body = el("g", { transform: `translate(${i.x} ${i.y}) rotate(${i.rotation})` });
  body.append(el("rect", { x: -i.width / 2, y: -i.depth / 2, width: i.width, height: i.depth, rx: Math.min(3, i.width / 8, i.depth / 8), fill }));
  // A heavier line marks the front, so rotation is visible.
  if (i.layer === "standing") {
    const inset = Math.min(2, i.depth / 6);
    body.append(el("line", { class: "front", x1: -i.width * 0.35, x2: i.width * 0.35, y1: i.depth / 2 - inset, y2: i.depth / 2 - inset }));
  }
  g.append(body);

  // Labels stay upright whatever the rotation.
  const b = bounds(i);
  const w = b.right - b.left;
  const h = b.bottom - b.top;
  const size = Math.min(7, (w * 0.9) / (i.label.length * 0.6), h * 0.55);
  const dimSize = Math.min(5, (w * 0.9) / (dims.length * 0.55));
  const both = h > (size + dimSize) * 1.7 && dimSize > 2.5;
  const ink = inkOn(fill);
  g.append(el("text", { x: i.x, y: i.y + (both ? -size * 0.1 : size * 0.35), "font-size": size, fill: ink }, i.label));
  if (both) g.append(el("text", { class: "dims", x: i.x, y: i.y + dimSize * 1.2, "font-size": dimSize, fill: ink }, dims));
  return g;
}

/** Keeps one image element, so the picture doesn't reload on every redraw. */
export function renderBackdrop(target: Element, l: Layout) {
  const b = l.background;
  if (!b) return target.replaceChildren();
  const image = target.firstElementChild ?? target.appendChild(el("image", { preserveAspectRatio: "none" }));
  const href = `/api/plan-image?id=${b.imageId}`;
  if (image.getAttribute("href") !== href) image.setAttribute("href", href);
  for (const k of ["x", "y", "width", "height", "opacity"] as const) image.setAttribute(k, String(b[k]));
}

export function renderStructure(target: Element, l: Layout) {
  const out: SVGElement[] = l.rooms.map((r) => poly(r.points, "room"));
  for (const w of l.walls) out.push(...[...wallPieces(l, w), ...wallCorners(l, w)].map((p) => poly(p, "wall")));
  for (const o of l.openings) {
    const w = l.walls.find((w) => w.id === o.wallId)!;
    if (o.type === "window") out.push(poly(wallSlab(w, o.offset, o.offset + o.width), "window"));
    if (o.type === "door") out.push(poly(doorSwing(o, w), "door"));
  }
  for (const r of l.rooms) {
    const xs = r.points.map((p) => p[0]);
    out.push(el("text", { class: "room-name", x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.min(...r.points.map((p) => p[1])) + 12, "font-size": 8 }, r.name));
  }
  target.replaceChildren(...out);
}

export function renderItems(target: Element, l: Layout, selected: string | null, warnings: Warning[]) {
  const warned = new Set(warnings.flatMap((w) => w.ids));
  const focused = target.contains(document.activeElement) ? document.activeElement?.getAttribute("data-id") : null;
  const rugsFirst = [...l.furniture].sort((a, b) => Number(a.layer === "standing") - Number(b.layer === "standing"));
  target.replaceChildren(
    ...l.fixtures.map((i) => drawItem(i, "fixture")),
    ...rugsFirst.map((i) => drawItem(i, `${warned.has(i.id) ? "warn" : ""} ${i.id === selected ? "selected" : ""}`)),
  );
  if (focused) target.querySelector<SVGElement>(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
}
