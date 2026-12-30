import type { Layout, Look, Operation } from "../core/schema.ts";
import { DEFAULT_LOOK } from "../core/solid.ts";
import { fmt } from "./render.ts";

type Save = (op: Operation, reverse: () => Operation[]) => Promise<string | null>;

/** The panel for wall color, floor and ceiling height, used by the 3D view. */
export function createFinishes(form: HTMLFormElement, layout: () => Layout | null, save: Save) {
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("change", () => {
    const l = layout();
    if (!l || !form.reportValidity()) return;
    const before = l.look ?? null;
    const look: Look = {
      ...(before ?? DEFAULT_LOOK),
      ceiling: input("ceiling").valueAsNumber,
      wall: input("wall").value,
      trim: input("trim").value,
      floor: { kind: input("kind").value as Look["floor"]["kind"], color: input("floor").value },
    };
    void save({ op: "set-look", look }, () => [{ op: "set-look", look: before }]);
  });
  return {
    draw() {
      const look = layout()?.look ?? DEFAULT_LOOK;
      const values = { ceiling: fmt(look.ceiling), wall: look.wall, trim: look.trim, kind: look.floor.kind, floor: look.floor.color };
      for (const [k, v] of Object.entries(values)) if (input(k) !== document.activeElement) input(k).value = v;
      form.querySelector<HTMLElement>("#assumed")!.hidden = !!layout()?.look;
    },
  };
}
