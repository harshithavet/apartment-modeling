import { z } from "zod";
import { axis, type Pt } from "./geometry.ts";
import { parse } from "./operations.ts";
import { Item, Look, Opening, type Layout, type Operation } from "./schema.ts";

/** Finishes, fixtures and door styles for one apartment, made to be loaded over its floor plan. */
export const Details = z.strictObject({
  kind: z.literal("floor-plan-details"),
  look: Look,
  fixtures: z.array(Item).max(500),
  /** `at` is the middle of a door or window on the plan. */
  openings: z.array(z.strictObject({ at: z.tuple([z.number(), z.number()]), changes: Opening.pick({ type: true, hinge: true, swing: true, sill: true, height: true, style: true }).partial() })).max(1000),
});

/** How far a door or window may be from where the details expect it, in inches. */
const SLACK = 3;

const middle = (l: Layout, o: Opening): Pt => axis(l.walls.find((w) => w.id === o.wallId)!).at(o.offset + o.width / 2);

/** The edits that add these details, and the ones that take them back. Throws if they are for another floor plan. */
export function detailEdits(l: Layout, input: unknown): { apply: Operation; reverse: Operation }[] {
  const d = parse(Details, input);
  const openings = structuredClone(l.openings);
  for (const { at, changes } of d.openings) {
    const near = openings.filter((o) => {
      const m = middle(l, o);
      return Math.hypot(m[0] - at[0], m[1] - at[1]) <= SLACK;
    });
    if (near.length !== 1) throw new Error("These details don't match this floor plan, so nothing was changed.");
    Object.assign(near[0], changes);
  }
  const plan = { op: "set-plan" as const, background: l.background ?? null, walls: l.walls };
  return [
    { apply: { ...plan, openings }, reverse: { ...plan, openings: l.openings } },
    { apply: { op: "set-fixtures", fixtures: d.fixtures }, reverse: { op: "set-fixtures", fixtures: l.fixtures } },
    { apply: { op: "set-look", look: d.look }, reverse: { op: "set-look", look: l.look ?? null } },
  ];
}
