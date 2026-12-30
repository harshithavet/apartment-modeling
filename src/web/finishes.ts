import type { Layout, Look, Operation } from "../core/schema.ts";
import { detailEdits } from "../core/details.ts";
import { DEFAULT_LOOK } from "../core/solid.ts";
import { fmt } from "./render.ts";

/** Saves edits so that one undo takes them all back. Returns whether all were saved. */
type Save = (edits: { apply: Operation; reverse: Operation }[]) => Promise<boolean>;

/** The panel for wall color, floor and ceiling height, used by the 3D view. */
export function createFinishes(form: HTMLFormElement, layout: () => Layout | null, save: Save, toast: (text: string) => void) {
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
    void save([{ apply: { op: "set-look", look }, reverse: { op: "set-look", look: before } }]);
  });

  const picker = form.querySelector<HTMLInputElement>("#details-file")!;
  form.querySelector<HTMLButtonElement>("#load-details")!.onclick = () => picker.click();
  picker.addEventListener("change", async (e) => {
    e.stopPropagation(); // not a change to the finishes above
    const file = picker.files?.[0];
    picker.value = "";
    const l = layout();
    if (!file || !l) return;
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
      if ((data as { kind?: unknown } | null)?.kind !== "floor-plan-details") throw new Error();
    } catch {
      return toast(`${file.name} isn't a 3D details file.`);
    }
    try {
      if (await save(detailEdits(l, data))) toast("3D details added. Undo takes them back.");
    } catch (error) {
      toast((error as Error).message);
    }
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
