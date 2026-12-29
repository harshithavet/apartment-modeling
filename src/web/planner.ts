import { axis, structureAt, wallSlab, type Pt } from "../core/geometry.ts";
import type { Background, Layout, Opening, Operation, Wall } from "../core/schema.ts";
import { round } from "./drag.ts";
import { autoPlan, type AutoPlan } from "./autoplan.ts";
import { openPicture, toJpeg } from "./picture.ts";
import { el, fmt, poly } from "./render.ts";
import { snapCorner } from "./trace.ts";

type Tool = "select" | "scale" | "wall" | "door" | "window" | "opening";

type Host = {
  layout(): Layout | null;
  /** Pixels per inch. */
  scale(): number;
  redraw(): void;
  fit(): void;
  toast(text: string): void;
  opened(): void;
  /** Saves an edit and remembers how to reverse it. Returns the id it touched, or null if it failed. */
  save(op: Operation, reverse: (id: string) => Operation[]): Promise<string | null>;
};

const HELP: Record<Tool, string> = {
  select: "Tap a wall, door or window to change or delete it.",
  scale: "Tap both ends of something whose length you know, such as a wall with its size printed on the plan.",
  wall: "Tap along the middle of a wall, corner to corner. Tap the last corner again to finish. Drag to move around.",
  door: "Tap a wall where the middle of the door goes.",
  window: "Tap a wall where the middle of the window goes.",
  opening: "Tap a wall where the middle of the gap goes.",
};
const WIDTHS = { door: 32, window: 36, opening: 36 };
const NAMES = { door: "Door", window: "Window", opening: "Open gap" };

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const feet = (n: number) => `${Math.floor(round(n) / 12)}' ${fmt(round(n) % 12)}"`;
const same = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;

/** The mode for uploading a plan, setting its scale and tracing it. */
export function createPlanner(host: Host) {
  let on = false;
  let tool: Tool = "select";
  let points: Pt[] = [];
  let cursor: Pt | null = null;
  let picked: string | null = null;
  const form = $<HTMLFormElement>("#structure-form");
  const scaleForm = $<HTMLFormElement>("#scale-form");
  const input = (f: HTMLFormElement, name: string) => f.elements.namedItem(name) as HTMLInputElement;
  const reach = () => 12 / host.scale();

  const find = (): { wall?: Wall; opening?: Opening } => {
    const l = host.layout();
    return { wall: l?.walls.find((w) => w.id === picked), opening: l?.openings.find((o) => o.id === picked) };
  };

  function choose(next: Tool) {
    tool = next;
    points = [];
    cursor = null;
    if (next !== "select") picked = null;
    if (next in WIDTHS) $<HTMLInputElement>("#gap").value = String(WIDTHS[next as keyof typeof WIDTHS]);
    host.redraw();
  }

  function draw() {
    const l = host.layout();
    if (!l) return;
    document.body.classList.toggle("planning", on);
    $("#planner").hidden = !on;
    $("#palette").hidden = on;
    $("#plan-edit").textContent = l.background || l.walls.length ? "Edit floor plan" : "Add floor plan";
    $("#plan-upload").textContent = l.background ? "Replace picture" : "Upload image or PDF";
    $("#plan-image-tools").hidden = $("#scale-step").hidden = !l.background;
    const strength = $<HTMLInputElement>("#plan-opacity");
    if (l.background && strength !== document.activeElement) strength.value = String(l.background.opacity);
    for (const b of document.querySelectorAll<HTMLElement>("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
    $("#thickness-label").hidden = tool !== "wall";
    $("#gap-label").hidden = !(tool in WIDTHS);
    $("#tool-help").textContent = HELP[tool];
    scaleForm.hidden = !(tool === "scale" && points.length === 2);

    const { wall, opening } = on ? find() : {};
    form.hidden = !wall && !opening;
    const chosen = wall ?? opening;
    if (chosen) {
      $("#structure-title").textContent = opening ? NAMES[opening.type] : "Wall";
      for (const part of form.querySelectorAll<HTMLElement>("[data-for]")) {
        const need = part.dataset.for;
        part.hidden = need === "wall" ? !wall : need === "door" ? opening?.type !== "door" : !opening;
        for (const i of part.querySelectorAll("input")) i.disabled = part.hidden;
      }
      const values = wall ? { length: axis(wall).length, thickness: wall.thickness } : { width: opening!.width, offset: opening!.offset };
      const switched = form.dataset.id !== chosen.id;
      form.dataset.id = chosen.id;
      for (const [k, v] of Object.entries(values)) if (switched || input(form, k) !== document.activeElement) input(form, k).value = fmt(v);
    }
    drawGuides(l, wall, opening);
  }

  function drawGuides(l: Layout, wall?: Wall, opening?: Opening) {
    const out: SVGElement[] = [];
    if (wall) out.push(poly(wallSlab(wall, 0, axis(wall).length), "picked"));
    if (opening) {
      const on = l.walls.find((w) => w.id === opening.wallId)!;
      out.push(poly(wallSlab(on, opening.offset, opening.offset + opening.width), "picked"));
    }
    if (on) {
      const px = 1 / host.scale();
      const a = points[0];
      const b = points[1] ?? cursor;
      if (a && b && !same(a, b)) {
        out.push(el("line", { class: "guide", x1: a[0], y1: a[1], x2: b[0], y2: b[1] }));
        if (tool === "wall") out.push(el("text", { class: "guide-text", x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 - 8 * px, "font-size": 15 * px }, feet(Math.hypot(b[0] - a[0], b[1] - a[1]))));
      }
      for (const p of [...points, ...(cursor && (tool === "wall" || tool === "scale") && points.length < 2 ? [cursor] : [])]) out.push(el("circle", { class: "guide-dot", cx: p[0], cy: p[1], r: 5 * px }));
    }
    $("#overlay").replaceChildren(...out);
  }

  const corner = (l: Layout, p: Pt, free: boolean): Pt =>
    tool === "wall" ? snapCorner(l, p, points[0] ?? null, reach(), free) : p;

  function hover(p: Pt, free: boolean) {
    const l = host.layout();
    if (!l || (tool !== "wall" && tool !== "scale") || (tool === "scale" && points.length === 2)) return;
    cursor = corner(l, p, free);
    drawGuides(l);
  }

  function tap(raw: Pt, free: boolean) {
    const l = host.layout();
    if (!l) return;
    if (tool === "scale") {
      if (points.length === 2) points = [];
      points.push(raw);
      cursor = null;
      host.redraw();
      if (points.length === 2) input(scaleForm, "feet").select();
    } else if (tool === "wall") {
      const p = corner(l, raw, free);
      cursor = null;
      const start = points[0];
      if (!start) points = [p];
      else if (same(start, p)) points = [];
      else {
        const thickness = $<HTMLInputElement>("#thickness").valueAsNumber;
        if (!(thickness >= 0.5 && thickness <= 36)) return host.toast("Enter a wall thickness from 0.5 to 36 inches.");
        // Meeting an existing corner closes the shape; otherwise the next wall starts here.
        const closes = l.walls.some((w) => same(w.from, p) || same(w.to, p));
        points = closes ? [] : [p];
        void host.save({ op: "add-wall", wall: { from: start, to: p, thickness } }, (id) => [{ op: "remove-wall", id }]).then((id) => {
          if (id === null) { points = []; host.redraw(); }
        });
      }
      host.redraw();
    } else {
      const hit = structureAt(l, raw, reach());
      if (tool === "select") {
        picked = hit ? (hit.opening ?? hit.wall).id : null;
        host.redraw();
      } else if (!hit) host.toast(l.walls.length ? "Tap on a wall." : "Draw the wall first, then add this to it.");
      else void addOpening(hit.wall, hit.along, tool);
    }
  }

  async function addOpening(wall: Wall, along: number, type: Opening["type"]) {
    const width = $<HTMLInputElement>("#gap").valueAsNumber;
    const { length } = axis(wall);
    if (!(width >= 1)) return host.toast("Enter a width.");
    if (width > length) return host.toast(`That wall is only ${fmt(length)} inches long.`);
    const offset = Math.floor(Math.min(length - width, Math.max(0, Math.round(along - width / 2))) * 100) / 100;
    if (host.layout()!.openings.some((o) => o.wallId === wall.id && offset < o.offset + o.width && offset + width > o.offset)) {
      return host.toast("There's already a door or window there.");
    }
    const id = await host.save(
      { op: "add-opening", opening: { type, wallId: wall.id, offset, width, ...(type === "door" ? { hinge: "start" as const, swing: "left" as const } : {}) } },
      (id) => [{ op: "remove-opening", id }],
    );
    if (id === null) return;
    choose("select");
    picked = id;
    host.redraw();
  }

  function removePicked() {
    const { wall, opening } = find();
    if (wall) {
      const lost = host.layout()!.openings.filter((o) => o.wallId === wall.id);
      void host.save({ op: "remove-wall", id: wall.id }, () => [{ op: "add-wall", wall }, ...lost.map((o) => ({ op: "add-opening" as const, opening: o }))]);
    } else if (opening) void host.save({ op: "remove-opening", id: opening.id }, () => [{ op: "add-opening", opening }]);
    picked = null;
    host.redraw();
  }

  const editOpening = (o: Opening, changes: Partial<Omit<Opening, "id">>) => {
    const old = Object.fromEntries(Object.keys(changes).map((k) => [k, o[k as keyof Opening]]));
    return host.save({ op: "update-opening", id: o.id, changes }, (id) => [{ op: "update-opening", id, changes: old }]);
  };

  const setBackground = (next: Background | null) => {
    const before = host.layout()?.background ?? null;
    return host.save({ op: "set-background", background: next }, () => [{ op: "set-background", background: before }]);
  };

  const setPlan = (background: Background | null, walls: Wall[], openings: Opening[]) => {
    const l = host.layout()!;
    const before = { background: l.background ?? null, walls: l.walls, openings: l.openings };
    return host.save({ op: "set-plan", background, walls, openings }, () => [{ op: "set-plan", ...before }]);
  };

  const say = (text: string) => { $("#plan-result").textContent = text; $("#plan-result").hidden = !text; };

  async function storeImage(blob: Blob): Promise<string | null> {
    const res = await fetch("/api/plan-image", { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob });
    if (res.status === 401) { location.reload(); return null; }
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    return body.id;
  }

  async function applyAuto(auto: AutoPlan, imageId: string): Promise<boolean> {
    const l = host.layout()!;
    const used = new Set([...l.furniture, ...l.fixtures, ...l.rooms].map((e) => e.id));
    const name = (type: string) => {
      let n = 1;
      while (used.has(`${type}-${n}`)) n++;
      used.add(`${type}-${n}`);
      return `${type}-${n}`;
    };
    const walls = auto.walls.map((w) => ({ ...w, id: name("wall") }));
    const openings = auto.openings.map(({ wall, ...o }) => ({ ...o, id: name(o.type), wallId: walls[wall].id }));
    return (await setPlan({ ...auto.background, imageId, opacity: 0.6 }, walls, openings)) !== null;
  }

  function describe(auto: AutoPlan): string {
    const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
    const kinds = (type: string) => auto.openings.filter((o) => o.type === type).length;
    const size = `${feet(Math.round(auto.size.width))} × ${feet(Math.round(auto.size.height))}`;
    const from = {
      area: `The scale comes from the printed ${auto.printedArea?.toLocaleString("en-US")} sq ft`,
      sizes: "The scale comes from the printed room sizes",
      doors: "No measurements could be used, so the scale is only a guess from the door widths. Set it below",
      none: "No measurements could be read. Mark a length you know to set the scale",
    }[auto.scale];
    return `Found ${count(auto.walls.length, "wall piece")}, ${count(kinds("door"), "door")} and ${count(kinds("window"), "window")}. ${from}.` +
      (auto.scale === "none" ? "" : ` The unit measures ${size} outside.`) +
      (auto.closed ? "" : " The outer walls have a gap, so look for missing pieces.") +
      (auto.scale === "none" ? "" : " Check one length you know before relying on it.");
  }

  // ---------- controls ----------
  $("#plan-edit").onclick = () => { on = true; host.opened(); choose(host.layout()?.walls.length ? "select" : "wall"); };
  $("#plan-done").onclick = () => { on = false; picked = null; choose("select"); };
  for (const b of document.querySelectorAll<HTMLElement>("[data-tool]")) b.onclick = () => choose(b.dataset.tool as Tool);

  const file = $<HTMLInputElement>("#plan-file");
  $("#plan-upload").onclick = () => file.click();
  file.addEventListener("change", async () => {
    const chosen = file.files?.[0];
    file.value = "";
    if (!chosen) return;
    const l = host.layout();
    if (!l || (l.walls.length && !confirm("Replace the current floor plan with this one? Your furniture stays, and you can undo this."))) return;
    const button = $<HTMLButtonElement>("#plan-upload");
    button.disabled = true;
    try {
      say("Opening your plan…");
      const picture = await openPicture(chosen);
      say("Finding the walls and reading the measurements. This can take up to a minute…");
      await new Promise((r) => setTimeout(r, 50)); // lets the message appear first
      const auto = await autoPlan(picture);
      const imageId = await storeImage(await toJpeg(picture, auto?.crop));
      if (!imageId) return;
      if (auto) {
        if (!(await applyAuto(auto, imageId))) return say("");
        say(describe(auto));
        host.fit();
        choose(auto.scale === "doors" || auto.scale === "none" ? "scale" : "select");
      } else {
        // A placeholder size of 40 feet, until the scale is set.
        const ratio = picture.width / picture.height;
        const [width, height] = ratio >= 1 ? [480, round(480 / ratio)] : [round(480 * ratio), 480];
        if ((await setPlan({ imageId, x: 0, y: 0, width, height, opacity: 0.6 }, [], [])) === null) return say("");
        say("The walls couldn't be read from this picture. Set the scale, then trace them.");
        host.fit();
        choose("scale");
      }
    } catch (e) {
      say("");
      host.toast(e instanceof TypeError ? "The picture couldn't be uploaded. Check your connection." : (e as Error).message);
    } finally {
      button.disabled = false;
      draw();
    }
  });
  $("#plan-remove").onclick = () => void setBackground(null);
  $<HTMLInputElement>("#plan-opacity").addEventListener("change", (e) => {
    const b = host.layout()?.background;
    if (b) void setBackground({ ...b, opacity: (e.target as HTMLInputElement).valueAsNumber });
  });

  scaleForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = host.layout()?.background;
    const [p, q] = points;
    const real = (input(scaleForm, "feet").valueAsNumber || 0) * 12 + (input(scaleForm, "inches").valueAsNumber || 0);
    if (!b || !p || !q) return;
    if (!(real > 0)) return host.toast("Enter the length of the line.");
    const k = real / Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!Number.isFinite(k) || Math.max(b.width, b.height) * k > 10_000) return host.toast("That would make the plan enormous. Mark the line again.");
    // The picture and everything drawn on it grow together from the picture's corner.
    const l = host.layout()!;
    const n = (v: number) => Math.round(v * k * 1000) / 1000;
    const move = ([x, y]: Pt): Pt => [b.x + n(x - b.x), b.y + n(y - b.y)];
    const saved = await setPlan(
      { ...b, width: b.width * k, height: b.height * k },
      l.walls.map((w) => ({ ...w, from: move(w.from), to: move(w.to), thickness: n(w.thickness) })),
      l.openings.map((o) => ({ ...o, offset: n(o.offset), width: n(o.width) })),
    );
    if (saved === null) return;
    say("");
    scaleForm.reset();
    host.fit();
    host.toast(`Scale set. The whole picture is ${feet(b.width * k)} wide. Furniture kept its own size.`);
    choose(host.layout()?.walls.length ? "select" : "wall");
  });

  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("change", (e) => {
    const field = e.target as HTMLInputElement;
    const { wall, opening } = find();
    if (!field.reportValidity()) return;
    const value = field.valueAsNumber;
    if (opening) void editOpening(opening, { [field.name]: value }).then(() => host.redraw());
    if (wall) {
      const [x, y] = axis(wall).at(value);
      const changes = field.name === "length" ? { to: [round(x), round(y)] as Pt } : { thickness: value };
      const old = field.name === "length" ? { to: wall.to } : { thickness: wall.thickness };
      void host.save({ op: "update-wall", id: wall.id, changes }, (id) => [{ op: "update-wall", id, changes: old }]);
    }
  });
  $("#flip-side").onclick = () => { const { opening: o } = find(); if (o) void editOpening(o, { swing: o.swing === "left" ? "right" : "left" }); };
  $("#flip-hinge").onclick = () => { const { opening: o } = find(); if (o) void editOpening(o, { hinge: o.hinge === "start" ? "end" : "start" }); };
  $("#structure-remove").onclick = removePicked;

  return {
    active: () => on,
    draw,
    hover,
    tap,
    /** Returns whether the key was used. */
    key(key: string): boolean {
      if (key === "Escape") { points = []; cursor = null; picked = null; host.redraw(); return true; }
      if ((key === "Delete" || key === "Backspace") && picked) { removePicked(); return true; }
      return false;
    },
  };
}
