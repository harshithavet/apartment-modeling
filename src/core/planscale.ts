import type { PlanReading } from "./readplan.ts";

/** Sizes in feet, and the area in square feet. */
export type Printed = { area: number | null; sizes: [number, number][] };
export type Scale = { inchesPerPixel: number; from: "area" | "sizes" | "doors" };

const FEET = String.raw`(\d{1,2})\s?['’′]\s?-?\s?(?:(\d{1,2})(?:\s?["”″]|''))?|(\d{1,2}(?:\.\d{1,2})?)`;
const SIZE = new RegExp(String.raw`(?<![\d.,])(?:${FEET})\s?(m\b)?\s?[xX×]\s?(?:${FEET})\s?(m\b)?(?![\d,])`, "g");

/** Picks the total area and room sizes out of the text on a plan. */
export function readPrinted(text: string): Printed {
  const number = (s: string) => Number(s.replace(/[,.\s](?=\d{3}$)/, ""));
  const areas = [...text.matchAll(/(?<![\d.,])(\d{1,2}[,.]\s?\d{3}|\d{3,4})\s*(?:sq|s\.?f\b|ft|square|²)/gi)].map((m) => number(m[1]));
  areas.push(...[...text.matchAll(/(?<![\d.,])(\d{2,3}(?:\.\d+)?)\s*(?:m²|(?:m2|sqm|sq\.? ?m)\b)/gi)].map((m) => Number(m[1]) * 10.764));
  // A raised 2 is often misread, so a lone number like 1,250 also counts.
  if (!areas.length) areas.push(...[...text.matchAll(/(?<![\d.,$])(\d{1,2},\d{3})/g)].map((m) => number(m[1])));
  const likely = areas.filter((a) => a >= 200 && a <= 20_000);

  const sizes: [number, number][] = [];
  for (const m of text.matchAll(SIZE)) {
    const unit = m[4] || m[8] ? 3.2808 : 1;
    const side = (i: number) => (m[i] ? Number(m[i]) + Number(m[i + 1] ?? 0) / 12 : Number(m[i + 2]) * unit);
    const pair: [number, number] = [side(1), side(5)];
    if (pair.every((n) => n >= 3 && n <= 60)) sizes.push(pair);
  }
  return { area: likely.length ? Math.max(...likely) : null, sizes };
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const DOOR_INCHES = 33;

/** Works out the scale, checking printed numbers against how wide the doors would be. */
export function chooseScale(plan: Pick<PlanReading, "walls" | "area" | "rooms">, printed: Printed): Scale | null {
  const doors = plan.walls.flatMap((w) => w.openings).filter((o) => o.type === "door").map((o) => o.width);
  const door = doors.length ? median(doors) : null;
  const plausible = (s: number) => door === null || (door * s > 22 && door * s < 50);

  if (printed.area && plan.area) {
    const s = Math.sqrt((printed.area * 144) / plan.area);
    if (plausible(s)) return { inchesPerPixel: s, from: "area" };
  }

  // Printed room sizes are rounded and unlabeled here, so find the scale that suits the most rooms.
  let best: { fits: number[]; error: number } | null = null;
  const fit = (s: number) => {
    const fits: number[] = [];
    let error = 0;
    for (const [a, b] of printed.sizes) {
      let closest: { s: number; off: number } | null = null;
      for (const { w, h } of plan.rooms) for (const [p, q] of [[a, b], [b, a]]) {
        const off = Math.max(Math.abs((w * s) / (p * 12) - 1), Math.abs((h * s) / (q * 12) - 1));
        if (off < 0.1 && (!closest || off < closest.off)) closest = { s: Math.sqrt((p * 12 * q * 12) / (w * h)), off };
      }
      if (closest) { fits.push(closest.s); error += closest.off; }
    }
    return { fits, error };
  };
  for (const [a, b] of printed.sizes) for (const { w, h } of plan.rooms) {
    const s = Math.sqrt((a * 12 * b * 12) / (w * h));
    if (!plausible(s)) continue;
    const f = fit(s);
    if (f.fits.length && (!best || f.fits.length > best.fits.length || (f.fits.length === best.fits.length && f.error < best.error))) best = f;
  }
  // One match could be luck unless the doors agree.
  if (best && (best.fits.length > 1 || door !== null)) return { inchesPerPixel: median(best.fits), from: "sizes" };
  return door === null ? null : { inchesPerPixel: DOOR_INCHES / door, from: "doors" };
}
