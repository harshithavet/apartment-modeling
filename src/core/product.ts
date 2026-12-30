import type { Preset } from "./presets.ts";
import { PRESETS } from "./presets.ts";

/** One size found on a product page, in inches. */
export type Size = { width: number; depth: number; height?: number; source: string; score: number; round?: boolean };

const NUM = String.raw`\d{1,4}(?:\.\d+)?(?:[ -]\d{1,2}/\d{1,2})?`;
const UNIT = String.raw`(?:"|inches\b|inch\b|in\b\.?|feet\b|foot\b|ft\b\.?|'|centimeters?\b|cm\b|mm\b)`;
// 84", 84 in, 5'3", 213 cm, or a bare number.
export const LEN = String.raw`(?:\d{1,2}\s?'\s?${NUM}\s?"|${NUM}\s?${UNIT}|${NUM})(?:\s?\([^()\n]{1,20}\))?`;
const WORD = String.raw`(?:width|wide|depth|deep|height|high|tall|length|long|diameter|diam\b\.?|dia\b\.?)`;
const LETTER = String.raw`[wdhl](?![a-z0-9])\.?`;
const HINT = String.raw`(?:\s?\((?:in|inches|cm|w|d|h|l)\.?\))?`;
const LABELLED = new RegExp(
  String.raw`(?<![\d./])(?<a>${LEN})\s?-?(?:(?<aw>${WORD})(?!\s*(?:[:=]|${HINT}\s*\d))|(?<al>${LETTER})(?!\s?[:=]))` +
  String.raw`|(?<![a-z0-9])(?<bl>${WORD}|${LETTER})${HINT}\s*[:=-]?\s*(?<b>${LEN})(?![\d])`, "gi");
const PLAIN = new RegExp(String.raw`(?<![\d./x])(${LEN})\s?x\s?(${LEN})(?:\s?x\s?(${LEN}))?(?!\s?x?\s?\d)`, "gi");

/** Parts of the product, or its box, rather than its outside size. */
const PART = /seat|arm|back|cushion|leg|drawer|shel[fv]|interior|inside|inner|clearance|door|headboard|footboard|rail|pillow|top\b|base\b|between|weight|opening|under|mattress|extended|reclined|swatch|image/i;
const BOX = /packag|packed|carton|\bbox|shipping|shipped/i;
const WHOLE = /overall|dimensions|product|assembled|exterior/i;

export const tidyText = (s: string) =>
  s.replace(/\u00a0|\u202f|\t/g, " ").replace(/[“”″〞]|''|’’|′′/g, '"').replace(/[’′‘]/g, "'").replace(/[×✕✖⨯]/g, "x")
    .replace(/½/g, " 1/2").replace(/¼/g, " 1/4").replace(/¾/g, " 3/4").replace(/(\d) {2,}(\d\/\d)/g, "$1 $2")
    .replace(/ +/g, " ").replace(/ ?\n[ \n]*/g, "\n");

const number = (s: string) => {
  const m = /^([\d.]+)(?:[ -](\d+)\/(\d+))?/.exec(s.trim())!;
  return Number(m[1]) + (m[2] ? Number(m[2]) / Number(m[3]) : 0);
};

type Unit = "in" | "ft" | "cm" | "mm";
const PER_INCH: Record<Unit, number> = { in: 1, ft: 1 / 12, cm: 2.54, mm: 25.4 };

function measure(raw: string): { value: number; unit: Unit | null } {
  const text = raw.replace(/\(.*$/, "").trim();
  const feet = new RegExp(`^(\\d{1,2})\\s?'\\s?(${NUM})\\s?"$`).exec(text);
  if (feet) return { value: Number(feet[1]) * 12 + number(feet[2]), unit: "in" };
  const u = /["'a-z]+/i.exec(text)?.[0].toLowerCase();
  const unit = !u ? null : u === '"' || u.startsWith("in") ? "in" : u === "'" || u.startsWith("f") ? "ft" : u === "mm" ? "mm" : "cm";
  return { value: number(text), unit };
}

/** Bare numbers take the unit used beside them, or inches. */
export function inches(raws: string[]): number[] {
  const all = raws.map(measure);
  const shared = all.findLast((m) => m.unit)?.unit ?? "in";
  return all.map((m) => Math.round((m.value / PER_INCH[m.unit ?? shared]) * 100) / 100);
}

type Axis = "w" | "d" | "h" | "l" | "o";
const axisOf = (label: string): Axis => {
  const l = label.toLowerCase();
  if (l.startsWith("dia")) return "o";
  if (l.startsWith("dee") || l.startsWith("dep")) return "d";
  return l === "tall" ? "h" : (l[0] as Axis);
};

/** What the text just before a measurement says it belongs to. */
function lead(text: string, from: number, to: number): string {
  const before = text.slice(Math.max(from, to - 60), to);
  const lines = before.split("\n");
  const own = lines.pop()!;
  if (/[a-z]/i.test(own)) return own;
  // Specs often put the heading on the line above.
  const heading = lines.pop() ?? "";
  return heading.split(" ").length <= 3 || /dimension|size|measure/i.test(heading) ? heading : "";
}

function size(m: Partial<Record<Axis, number>>, source: string, score: number): Size | null {
  const width = m.w ?? m.o ?? m.l;
  const depth = m.d ?? (m.w !== undefined ? m.l : undefined) ?? m.o;
  if (width === undefined || depth === undefined) return null;
  if (![width, depth].every((n) => n >= 3 && n <= 300)) return null;
  return { width, depth, ...(m.h === undefined ? {} : { height: m.h }), ...(m.w === undefined && m.o !== undefined ? { round: true } : {}), source: source.replace(/\s+/g, " ").trim(), score };
}

/** Finds product sizes in page text, most likely first. The caller should let a person confirm. */
export function findSizes(raw: string): Size[] {
  const text = tidyText(raw);
  const found: Size[] = [];

  type Group = { parts: { axis: Axis; raw: string }[]; start: number; end: number; lead: string; context: string };
  let group: Group | null = null;
  let previousEnd = 0;
  const finish = () => {
    if (!group) return;
    const values = inches(group.parts.map((p) => p.raw));
    const m = Object.fromEntries(group.parts.map((p, i) => [p.axis, values[i]]));
    // A box size is worth offering if nothing else turns up; a seat size never is.
    const part = PART.test(group.lead.replace(BOX, ""));
    const { context } = group;
    const s = part ? null : size(m, text.slice(group.start, group.end), 10 + (m.h ? 2 : 0) + (WHOLE.test(context) ? 3 : 0) - (BOX.test(context) ? 9 : 0));
    if (s) found.push(s);
    group = null;
  };
  for (const hit of text.matchAll(LABELLED)) {
    const g = hit.groups!;
    const axis = axisOf(g.aw ?? g.al ?? g.bl);
    const start = hit.index;
    const end = start + hit[0].length;
    const last = group as Group | null;
    const since = last?.end ?? previousEnd;
    const before = lead(text, since, start);
    if (last && (start - last.end > 40 || last.parts.some((p) => p.axis === axis) || PART.test(before) || BOX.test(before) || (PART.test(last.lead) && /[\n;.]/.test(text.slice(last.end, start))))) finish();
    group ??= { parts: [], start, end, lead: before, context: text.slice(Math.max(since, start - 60), start) };
    group.parts.push({ axis, raw: g.a ?? g.b });
    group.end = previousEnd = end;
  }
  finish();

  for (const hit of text.matchAll(PLAIN)) {
    const parts = hit.slice(1).filter(Boolean);
    if (!parts.some((p) => measure(p).unit)) continue;
    const before = lead(text, 0, hit.index);
    if (PART.test(before)) continue;
    // "H x W x D: 30 x 40 x 20 in" states its own order.
    const order = [.../\b([wdhl]) ?x ?([wdhl])(?: ?x ?([wdhl]))?\b/gi.exec(before)?.slice(1).filter(Boolean) ?? []].map((a) => axisOf(a));
    const axes: Axis[] = order.length === parts.length ? order : ["w", "d", "h"];
    const values = inches(parts);
    const s = size(Object.fromEntries(parts.map((_, i) => [axes[i], values[i]])), hit[0], (order.length ? 9 : 4) + (parts.length === 3 ? 2 : 0) - (BOX.test(before) ? 9 : 0));
    if (s) found.push(s);
  }

  found.sort((a, b) => b.score - a.score);
  return found.filter((s, i) => found.findIndex((o) => o.width === s.width && o.depth === s.depth) === i).slice(0, 6);
}

const UNIT_CODES: Record<string, string> = { INH: "in", FOT: "ft", CMT: "cm", MMT: "mm" };

/** Reads schema.org Product data, which many stores embed for search engines. */
export function readStructured(data: unknown): { name?: string; sizes: Size[]; photos: string[]; about: string } {
  const products: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth = 0) => {
    if (depth > 8 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Record<string, unknown>;
    if ([o["@type"]].flat().some((t) => t === "Product" || t === "ProductGroup")) products.push(o);
    else Object.values(o).forEach((x) => walk(x, depth + 1));
  };
  walk(data);
  const sizes: Size[] = [];
  for (const p of products) {
    const read = (v: unknown): string => {
      if (typeof v === "string" || typeof v === "number") return String(v);
      const q = (v ?? {}) as { value?: unknown; unitCode?: string; unitText?: string };
      return q.value === undefined ? "" : `${q.value} ${UNIT_CODES[q.unitCode ?? ""] ?? q.unitText ?? ""}`;
    };
    const extra = ([p.additionalProperty].flat() as { name?: string; value?: unknown }[]).filter((x) => x?.name);
    const line = (k: string) => {
      const v = read(p[k]) || read(extra.find((x) => new RegExp(`^(overall |product )?${k}\\b`, "i").test(x.name!))?.value);
      return v ? `${k}: ${v}` : "";
    };
    const stated = ["width", "depth", "height"].map(line).filter(Boolean).join("\n");
    sizes.push(...findSizes(stated).map((s) => ({ ...s, score: s.score + 5 })));
  }
  const name = products.map((p) => p.name).find((n) => typeof n === "string") as string | undefined;
  // Pages often describe other products too. The first one is the page's own.
  const own = products[0] ?? {};
  const address = (v: unknown): string[] => {
    if (typeof v === "string") return [v];
    const o = (v ?? {}) as Record<string, unknown>;
    return [o.contentUrl, o.url, o.src].filter((x) => typeof x === "string").slice(0, 1) as string[];
  };
  const words = [own.description, own.material, own.color].flat().filter((x) => typeof x === "string");
  return { name, sizes, photos: [own.image].flat().flatMap(address), about: words.join("\n") };
}

const KINDS: [RegExp, string][] = [
  [/\brug\b/i, "rug"], [/night ?stand|bedside/i, "nightstand"], [/dresser|chest of drawers|\bchest\b/i, "dresser"],
  [/tv stand|media (console|stand)|entertainment/i, "tv-stand"], [/coffee table|cocktail table|ottoman/i, "coffee-table"],
  [/book ?(shelf|case)/i, "bookshelf"], [/\bdesk\b(?!(?: \w+)? chair)/i, "desk"], [/dining table|kitchen table/i, "dining-table"],
  [/sofa|couch|loveseat|sectional|settee/i, "sofa"], [/recliner|arm ?chair|accent chair|swivel chair|chair and a half/i, "armchair"],
  [/chair|stool/i, "chair"], [/\bbed\b/i, "bed"],
];

/** The preset a product name sounds like, used for its color and whether it lies flat. */
export function presetFor(name: string): Preset | undefined {
  const type = KINDS.find(([re]) => re.test(name))?.[1];
  return PRESETS.find((p) => p.type === type);
}
