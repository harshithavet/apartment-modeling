import { boxOf, doorSwing, place, swings, wallCorners, wallPieces, wallSlab, type Pt, type Warning } from "../core/geometry.ts";
import { colorOf } from "../core/presets.ts";
import type { Item, Layout } from "../core/schema.ts";
import { localMarks, localOutline } from "../core/shape.ts";
import { feetInches, spaces, type Space } from "../core/spaces.ts";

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
  const plain = !i.shape || i.shape.kind === "rect";
  if (!plain) body.append(el("polygon", { class: "body", points: localOutline(i).join(" "), fill }));
  else body.append(el("rect", { class: "body", x: -i.width / 2, y: -i.depth / 2, width: i.width, height: i.depth, rx: Math.min(3, i.width / 8, i.depth / 8), fill }));
  if (i.design?.use === "whole") {
    g.classList.add("patterned");
    const clip = `clip-${i.id}`;
    const edge = el("clipPath", { id: clip });
    edge.append(plain ? el("rect", { x: -i.width / 2, y: -i.depth / 2, width: i.width, height: i.depth }) : el("polygon", { points: localOutline(i).join(" ") }));
    body.append(edge, el("image", { href: `/api/design?id=${i.design.imageId}`, x: -i.width / 2, y: -i.depth / 2, width: i.width, height: i.depth, preserveAspectRatio: "none", "clip-path": `url(#${clip})` }));
  }
  // A heavier line marks the front, so rotation is visible.
  const { front, label } = localMarks(i);
  if (front && i.layer === "standing") body.append(el("line", { class: "front", x1: front[0][0], y1: front[0][1], x2: front[1][0], y2: front[1][1] }));
  g.append(body);

  // Labels read the same way whatever the rotation.
  const [lw, ld] = [label.width / 2, label.depth / 2];
  const b = boxOf(place(i, [[label.x - lw, label.y - ld], [label.x + lw, label.y - ld], [label.x + lw, label.y + ld], [label.x - lw, label.y + ld]]));
  const [cx, cy] = [(b.left + b.right) / 2, (b.top + b.bottom) / 2];
  const [across, down] = [b.right - b.left, b.bottom - b.top];
  const fitText = (w: number, h: number) => Math.min(7, (w * 0.9) / (i.label.length * 0.6), h * 0.55);
  // On a tall narrow piece the text runs upward, if that makes it readable.
  const upward = fitText(across, down) < 5 && fitText(down, across) > fitText(across, down) * 1.2;
  const [w, h] = upward ? [down, across] : [across, down];
  const size = fitText(w, h);
  const dimSize = Math.min(5, (w * 0.9) / (dims.length * 0.55));
  const both = h > (size + dimSize) * 1.7 && dimSize > 2.5;
  const ink = i.design?.use === "whole" ? "#14203a" : inkOn(fill);
  const turn: Attrs = upward ? { transform: `rotate(-90 ${cx} ${cy})` } : {};
  g.append(el("text", { ...turn, x: cx, y: cy + (both ? -size * 0.1 : size * 0.35), "font-size": size, fill: ink }, i.label));
  if (both) g.append(el("text", { ...turn, class: "dims", x: cx, y: cy + dimSize * 1.2, "font-size": dimSize, fill: ink }, dims));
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
    if (o.type === "door") out.push(poly(swings(o) ? doorSwing(o, w) : wallSlab(w, o.offset, o.offset + o.width), o.style === "sliding" ? "window" : "door"));
  }
  for (const r of l.rooms) {
    const xs = r.points.map((p) => p[0]);
    out.push(el("text", { class: "room-name", x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.min(...r.points.map((p) => p[1])) + 12, "font-size": 8 }, r.name));
  }
  target.replaceChildren(...out);
}

let measured: { key: string; list: Space[] } = { key: "", list: [] };

/** Labels each room with its clear size, using a line across the top and one down the left. */
export function renderSizes(target: Element, l: Layout, on: boolean) {
  if (!on) return target.replaceChildren();
  const key = JSON.stringify(l.walls);
  if (measured.key !== key) measured = { key, list: spaces(l) };
  target.replaceChildren(...measured.list.flatMap(({ x, y, width, height }) => {
    const size = Math.min(9, Math.min(width, height) * 0.13);
    const inset = size * 1.3;
    const tick = size * 0.35;
    const line = (x1: number, y1: number, x2: number, y2: number) => el("line", { x1, y1, x2, y2 });
    const [ax, ay] = [x + inset, y + inset];
    const [mx, my] = [x + width / 2, y + height / 2];
    return [
      line(x, ay, x + width, ay), line(x + 0.5, ay - tick, x + 0.5, ay + tick), line(x + width - 0.5, ay - tick, x + width - 0.5, ay + tick),
      line(ax, y, ax, y + height), line(ax - tick, y + 0.5, ax + tick, y + 0.5), line(ax - tick, y + height - 0.5, ax + tick, y + height - 0.5),
      el("text", { x: mx, y: ay + size * 0.35, "font-size": size }, feetInches(width)),
      el("text", { x: ax, y: my + size * 0.35, "font-size": size, transform: `rotate(-90 ${ax} ${my})` }, feetInches(height)),
    ];
  }));
}

export function renderItems(target: Element, l: Layout, selected: string | null, warnings: Warning[]) {
  const warned = new Set(warnings.flatMap((w) => w.ids));
  const focused = target.contains(document.activeElement) ? document.activeElement?.getAttribute("data-id") : null;
  const rugsFirst = [...l.furniture].sort((a, b) => Number(a.layer === "standing") - Number(b.layer === "standing"));
  target.replaceChildren(
    ...l.fixtures.map((i) => drawItem(i, i.lift ? "fixture raised" : "fixture")),
    ...rugsFirst.map((i) => drawItem(i, `${warned.has(i.id) ? "warn" : ""} ${i.id === selected ? "selected" : ""}`)),
  );
  if (focused) target.querySelector<SVGElement>(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
}
