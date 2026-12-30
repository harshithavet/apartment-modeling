import type { Shape } from "../core/schema.ts";
import { flip, localMarks, localOutline, shapeProblem, typicalShape } from "../core/shape.ts";
import { el, fmt } from "./render.ts";

type Kind = "rect" | "l" | "u" | "corner" | "round" | "barrel";
const NAMES: Record<Kind, string> = { rect: "Rectangle", l: "L-shape", u: "U-shape", corner: "Corner, angled front", round: "Round", barrel: "Rounded back" };

const kindOf = (s?: Shape): Kind => (!s ? "rect" : s.kind !== "sectional" ? s.kind : s.left && s.right ? "u" : "l");

export type ShapeEditor = {
  /** Shows a shape. A note says where its numbers came from. */
  set(size: { width: number; depth: number }, shape?: Shape, note?: string): void;
  resize(size: { width: number; depth: number }): void;
  get(): Shape | undefined;
};

/** A small form for picking a shape and its inner sizes, with a preview. */
export function createShapeEditor(host: HTMLElement, options: { desk?: () => boolean; onChange?: (s: Shape) => void } = {}): ShapeEditor {
  let shape: Shape | undefined;
  let size = { width: 0, depth: 0 };

  const select = document.createElement("select");
  for (const [k, name] of Object.entries(NAMES)) select.append(new Option(name, k));
  const pick = document.createElement("label");
  pick.append("Shape ", select);
  const note = Object.assign(document.createElement("p"), { className: "shape-note", hidden: true });
  const fields = Object.assign(document.createElement("div"), { className: "shape-fields" });
  const turn = Object.assign(document.createElement("button"), { type: "button", textContent: "Flip left/right" });
  const preview = el("svg", { class: "shape-preview", role: "img", "aria-label": "Shape preview, front at the bottom" });
  const caption = Object.assign(document.createElement("small"), { textContent: "Front is at the bottom" });
  host.classList.add("shape-editor");
  host.append(pick, note, fields, turn, preview, caption);

  const ready = () => size.width > 0 && size.depth > 0;

  function edit(next: Shape) {
    shape = next;
    drawPreview();
    const problem = ready() ? shapeProblem({ ...size, shape }) : null;
    note.classList.toggle("bad", !!problem);
    if (problem) { note.textContent = `This piece ${problem}.`; note.hidden = false; return; }
    note.hidden = true;
    options.onChange?.(next);
  }

  function number(label: string, value: number, apply: (n: number) => Shape, min = 1) {
    const l = document.createElement("label");
    const input = Object.assign(document.createElement("input"), { type: "number", min: String(min), step: "any", required: true, value: fmt(value) });
    input.onchange = () => { if (input.reportValidity()) edit(apply(input.valueAsNumber)); };
    l.append(`${label} (in) `, input);
    fields.append(l);
  }

  function drawFields() {
    fields.replaceChildren();
    if (shape?.kind === "corner") number("Depth of the straight ends", shape.side, (side) => ({ kind: "corner", side }), 0);
    if (shape?.kind !== "sectional") return;
    const current = () => shape as Extract<Shape, { kind: "sectional" }>;
    number("Main part depth", shape.back, (back) => ({ ...current(), back }));
    const both = !!(shape.left && shape.right);
    for (const side of ["left", "right"] as const) {
      const arm = shape[side];
      if (!arm) continue;
      const name = both ? (side === "left" ? "Left part" : "Right part") : "Long part";
      number(`${name} width`, arm.width, (width) => ({ ...current(), [side]: { ...current()[side]!, width } }));
      if (both) number(`${name} length`, arm.length ?? size.depth, (length) => ({ ...current(), [side]: { width: current()[side]!.width, ...(Math.abs(length - size.depth) < 0.01 ? {} : { length }) } }));
    }
  }

  function drawPreview() {
    const kind = kindOf(shape);
    select.value = kind;
    turn.hidden = shape?.kind !== "sectional";
    const show = kind !== "rect" && ready();
    preview.toggleAttribute("hidden", !show);
    caption.hidden = !show;
    if (!show) return;
    const pad = Math.max(size.width, size.depth) * 0.04;
    preview.setAttribute("viewBox", `${-size.width / 2 - pad} ${-size.depth / 2 - pad} ${size.width + pad * 2} ${size.depth + pad * 2}`);
    const { front } = localMarks({ ...size, shape });
    preview.replaceChildren(
      el("polygon", { points: localOutline({ ...size, shape }).join(" "), class: "body" }),
      ...(front ? [el("line", { x1: front[0][0], y1: front[0][1], x2: front[1][0], y2: front[1][1], class: "front" })] : []),
    );
  }

  select.onchange = () => {
    if (!ready()) {
      drawPreview();
      note.textContent = "Enter the overall width and depth first.";
      note.hidden = false;
      return;
    }
    const next = typicalShape(select.value as Kind, size.width, size.depth, options.desk?.());
    edit(next);
    drawFields();
    if (next.kind === "sectional" || next.kind === "corner") {
      note.textContent = "Estimated: check these against the product.";
      note.hidden = false;
    }
  };
  turn.onclick = () => { if (shape) { edit(flip(shape)); drawFields(); } };
  // Keeps the surrounding form from treating these as its own fields.
  host.addEventListener("change", (e) => e.stopPropagation());

  const editor: ShapeEditor = {
    set(next, s, text = "") {
      size = { ...next };
      shape = s;
      note.classList.remove("bad");
      note.textContent = text;
      note.hidden = !text;
      if (!fields.contains(document.activeElement)) drawFields();
      drawPreview();
    },
    resize(next) {
      size = { ...next };
      drawPreview();
    },
    get: () => (shape?.kind === "rect" ? undefined : shape),
  };
  editor.set(size);
  return editor;
}
