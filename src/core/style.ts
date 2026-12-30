import { z } from "zod";
import { presetFor } from "./product.ts";
import type { Item, Material, Shape } from "./schema.ts";

type Options = Record<string, string>;
type Part = { name: string; options: Options };

const TRIM = { name: "Legs and trim made of", options: { wood: "Wood", metal: "Metal", painted: "Painted" } } satisfies Part;

/** Everything a piece can be built from. The choices on screen, the checks and the photo reader all use this list. */
export const PARTS = {
  seat: {
    body: { name: "Body", options: { full: "Upholstered down to the base", light: "Seat on legs or a stand" } },
    back: { name: "Back", options: { solid: "Straight panel", curved: "Curved", wrap: "Wraps around the sides", slats: "Upright slats", ladder: "Level slats", spindles: "Thin rods", cross: "X shape", mesh: "Mesh", none: "No back" } },
    surface: { name: "Back surface", options: { smooth: "Smooth", cushions: "Loose cushions", buttons: "Button tufted", channels: "Upright channels" } },
    arms: { name: "Arms", options: { none: "None", square: "Square", rolled: "Rolled", slope: "Sloping down", flared: "Flared out", thin: "Thin frame" } },
    cushions: { name: "Seat cushions", options: { "1": "1", "2": "2", "3": "3", "4": "4" } },
    base: { name: "Base", options: { straight: "Straight legs", tapered: "Tapered legs", wheels: "Wheels", star: "Swivel, four feet", disc: "Round disc", sled: "Sled frame", plinth: "Solid plinth", skirt: "Fabric to the floor" } },
    trim: TRIM,
  },
  table: {
    corners: { name: "Top corners", options: { square: "Square", rounded: "Rounded" } },
    top: { name: "Top", options: { thin: "Thin", thick: "Thick" } },
    base: { name: "Base", options: { straight: "Straight legs", tapered: "Tapered legs", angled: "Angled legs", hairpin: "Hairpin legs", pedestal: "One post", drum: "Cone or drum", cross: "Crossed legs", sled: "Frame at each end", panel: "Solid sides" } },
    storage: { name: "Drawers or shelf", options: { none: "None", drawers: "Drawers under the top", left: "Drawers on the left", right: "Drawers on the right", both: "Drawers on both sides", shelf: "Lower shelf" } },
    trim: TRIM,
  },
  storage: {
    front: { name: "Front", options: { drawers: "Drawers", doors: "Doors", open: "Open shelves", mixed: "Open above, doors below", sides: "Doors at the sides, open middle" } },
    rows: { name: "Rows", options: { "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6" } },
    columns: { name: "Columns", options: { "1": "1", "2": "2", "3": "3", "4": "4" } },
    handles: { name: "Handles", options: { bar: "Bars", knob: "Knobs", cup: "Cups", none: "None" } },
    base: { name: "Base", options: { straight: "Straight legs", tapered: "Tapered legs", sled: "Metal frame", plinth: "Solid to the floor" } },
    trim: TRIM,
  },
  bed: {
    headboard: { name: "Headboard", options: { panel: "Straight panel", arched: "Arched", wing: "With side wings", slats: "Slats", rods: "Metal rods", none: "None" } },
    surface: { name: "Headboard surface", options: { smooth: "Smooth", buttons: "Button tufted", channels: "Upright channels", panels: "Framed panels" } },
    footboard: { name: "Footboard", options: { none: "None", low: "Low", high: "High" } },
    base: { name: "Base", options: { box: "Down to the floor", legs: "On legs", drawers: "With drawers" } },
    trim: TRIM,
  },
} satisfies Record<string, Record<string, Part>>;

export type Kind = keyof typeof PARTS;
export const KIND_NAMES: Record<Kind, string> = { seat: "Chair, sofa or stool", table: "Table or desk", storage: "Cabinet, dresser or shelves", bed: "Bed" };
export const partsOf = (kind: Kind): [string, Part][] => Object.entries(PARTS[kind]);

type Choices<K extends Kind> = { [P in keyof (typeof PARTS)[K]]: (typeof PARTS)[K][P] extends { options: infer O } ? keyof O & string : never };
export type StyleOf<K extends Kind> = { kind: K } & Choices<K>;
export type Style = { [K in Kind]: StyleOf<K> }[Kind];

const checks = Object.fromEntries(Object.entries(PARTS).map(([kind, parts]) => [kind, z.strictObject({
  kind: z.literal(kind), ...Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, z.enum(Object.keys(p.options) as [string, ...string[]])])),
})])) as unknown as Record<Kind, z.ZodType<Style>>;
export const Style: z.ZodType<Style> = z.union(Object.values(checks) as [z.ZodType<Style>, z.ZodType<Style>]);

/** The outline seen from above, apart from sectionals and corner pieces, which have measurements of their own. */
export type Outline = "rect" | "round" | "barrel";
export const OUTLINES: Record<Outline, string> = { rect: "Square or rectangle", barrel: "Rounded back", round: "Round or oval" };
export type Reading = { style: Style; outline?: Outline };

const KIND_OF: Record<string, Kind> = {
  sofa: "seat", armchair: "seat", chair: "seat", bed: "bed", "coffee-table": "table", "dining-table": "table", desk: "table",
  nightstand: "storage", dresser: "storage", "tv-stand": "storage", bookshelf: "storage",
};

/** What a piece seems to be: from its name first, then its type. */
export function kindFor(i: Pick<Item, "type" | "label">): Kind | undefined {
  const name = i.label.toLowerCase();
  if (/ottoman|pouf|stool|bench|recliner|chaise|glider|rocker/.test(name) && !/storage bed/.test(name)) return "seat";
  if (/end table|side table|console table|accent table|vanity|table\b/.test(name) && !/chair/.test(name)) return "table";
  if (/cabinet|sideboard|buffet|credenza|wardrobe|armoire|chest|shelf|shelving|bookcase/.test(name)) return "storage";
  return KIND_OF[presetFor(i.label)?.type ?? i.type];
}

type Subject = Pick<Item, "type" | "label" | "width" | "depth" | "height"> & { material?: Material; shape?: Shape };

/** The usual build for a kind of piece, adjusted by words on its page. */
export function styleFrom(i: Subject, about = "", kind = kindFor(i)): Reading | null {
  const r = kind ? usual(i, about, kind) : null;
  return r && { ...r, style: tidyStyle(r.style) };
}

function usual(i: Subject, about: string, kind: Kind): Reading {
  const text = `${i.label}\n${about}`.toLowerCase();
  const name = i.label.toLowerCase();
  const has = (re: RegExp) => re.test(text);
  const pick = <T extends string>(rules: [RegExp, T][], otherwise: T): T => rules.find(([re]) => re.test(name))?.[1] ?? rules.find(([re]) => re.test(text))?.[1] ?? otherwise;
  const surface = pick<"buttons" | "channels" | "smooth">([[/tuft/, "buttons"], [/channel/, "channels"]], "smooth");
  const metal = has(/\b(?:metal|steel|iron|chrome|brass) (?:base|legs?|frame|feet)\b|\b(?:metal|steel|iron|aluminum) \w+ (?:base|legs?|frame)\b/);

  if (kind === "seat") {
    const type = presetFor(i.label)?.type ?? i.type;
    const flat = /ottoman|pouf|bench|backless/.test(name) || (/stool/.test(name) && (i.height ?? 30) < 28);
    const office = /office|desk|task|gaming|computer/.test(name) || has(/caster|adjustable height|gas lift/);
    const lounge = type === "sofa" || type === "armchair" || /ottoman|pouf|chaise|recliner|glider|lounge/.test(name) || (i.width >= 28 && !office);
    const barrel = has(/barrel|tub chair|wraparound|wrap-around/) || (lounge && type !== "sofa" && has(/curved (?:back|silhouette|design|frame)|rounded (?:back|silhouette)/));
    const outline: Outline = /\bround\b|cuddl|pouf/.test(name) && (lounge || flat) ? "round" : barrel ? "barrel" : "rect";
    const swivel = has(/swivel/);
    const wood = i.material === "wood";
    return {
      outline,
      style: {
        kind, body: lounge ? "full" : "light",
        back: flat ? "none" : outline !== "rect" ? "wrap" : pick<StyleOf<"seat">["back"]>([[/windsor|spindle/, "spindles"], [/ladder ?-?back/, "ladder"], [/cross ?-?back|x-back/, "cross"], [/\bmesh\b/, "mesh"], [/slat/, "slats"], [/curved back|shell|bucket/, "curved"]], wood && !lounge ? "slats" : "solid"),
        surface: surface !== "smooth" ? surface : type === "sofa" || (lounge && outline === "rect") ? "cushions" : "smooth",
        arms: flat || outline !== "rect" ? "none" : pick<StyleOf<"seat">["arms"]>([[/armless/, "none"], [/roll(?:ed)? arm/, "rolled"], [/slop(?:ed|ing) arm|contoured arm/, "slope"], [/flared? arm/, "flared"], [/track arm|square arm/, "square"], [/arm ?chair|with arms|arm ?rests?/, lounge ? "square" : "thin"]], lounge ? "square" : office ? "thin" : "none"),
        cushions: String(Math.min(4, Math.max(1, Math.round((i.width - 14) / 27)))) as StyleOf<"seat">["cushions"],
        base: has(/sled/) ? "sled" : office && !has(/\blegs\b/) ? "wheels" : swivel ? (lounge ? "plinth" : "star") : has(/pedestal/) ? "disc" : has(/skirt/) ? "skirt" : type === "sofa" || wood || !lounge ? (has(/tapered/) || !wood ? "tapered" : "straight") : "tapered",
        trim: metal || (office && !wood) ? "metal" : "wood",
      },
    };
  }
  if (kind === "table") {
    const desk = /desk/.test(name);
    const round = /\bround\b|\boval\b|\bcircular\b/.test(name);
    return {
      outline: round ? "round" : "rect",
      style: {
        kind, corners: has(/rounded (?:corners|edges)|live edge/) ? "rounded" : "square", top: has(/thick|chunky|\bslab\b/) ? "thick" : "thin",
        base: pick<StyleOf<"table">["base"]>([[/hairpin/, "hairpin"], [/\bdrum\b|cone|fluted base|cylind/, "drum"], [/pedestal/, "pedestal"], [/trestle|x-base|x-shaped|cross(?:ed)? leg|crisscross/, "cross"], [/sled|u-shaped/, "sled"], [/waterfall|parsons panel|panel leg/, "panel"], [/angled leg|splayed/, "angled"], [/tapered/, "tapered"]], round && i.width > 30 ? "pedestal" : "straight"),
        storage: desk ? pick<StyleOf<"table">["storage"]>([[/writing desk|(?:two|2|three|3) (?:\w+ )?drawers/, "drawers"], [/executive|double pedestal/, "both"], [/file (?:cabinet|drawer)|pedestal/, "right"]], has(/drawer/) ? "drawers" : "none") : has(/drawer/) ? "drawers" : has(/lower shelf|open shelf|bottom shelf|with shelf/) ? "shelf" : "none",
        trim: metal ? "metal" : "wood",
      },
    };
  }
  if (kind === "storage") {
    const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    const count = (what: string) => { const m = text.match(new RegExp(`\\b(\\d{1,2}|${Object.keys(words).join("|")})[- ](?:\\w+[- ])?${what}`)); return m ? (words[m[1]] ?? Number(m[1])) : undefined; };
    const height = i.height ?? 34;
    const tv = /tv|media|entertainment|console/.test(name);
    const open = /book|shelf|shelving|etagere|étagère/.test(name);
    const drawers = count("drawers?");
    const columns = open ? 1 : drawers && drawers >= 5 && i.width > height ? 2 : drawers ? 1 : Math.min(4, Math.max(1, Math.round(i.width / (tv ? 20 : 22))));
    return { style: {
      kind,
      front: open ? (has(/doors?\b/) ? "mixed" : "open") : tv ? "sides" : /wardrobe|armoire|sideboard|buffet|credenza|cabinet/.test(name) && !drawers ? "doors" : "drawers",
      rows: String(Math.min(6, Math.max(1, drawers ? Math.ceil(drawers / columns) : open ? Math.round(height / 13) : tv ? 2 : Math.round(height / 11)))) as StyleOf<"storage">["rows"],
      columns: String(columns) as StyleOf<"storage">["columns"],
      handles: pick<StyleOf<"storage">["handles"]>([[/\bknobs?\b/, "knob"], [/cup pull/, "cup"], [/handle-?less|push-to-open|touch latch/, "none"]], open ? "none" : "bar"),
      base: open || has(/plinth/) ? "plinth" : has(/tapered/) ? "tapered" : metal ? "sled" : "straight",
      trim: metal ? "metal" : "wood",
    } };
  }
  return { style: {
    kind,
    headboard: pick<StyleOf<"bed">["headboard"]>([[/wing ?back|winged/, "wing"], [/arched|curved headboard|scalloped/, "arched"], [/slat(?:ted)? headboard|spindle/, "slats"], [/(?:metal|iron) bed/, "rods"], [/no headboard|bed frame only/, "none"]], "panel"),
    surface: surface !== "smooth" ? surface : has(/panel bed|panel headboard|shiplap/) && i.material !== "fabric" ? "panels" : "smooth",
    footboard: has(/sleigh|high footboard/) ? "high" : has(/footboard/) ? "low" : "none",
    base: has(/storage|drawer/) ? "drawers" : has(/\blegs\b|\bfeet\b/) ? "legs" : "box", trim: metal ? "metal" : "wood",
  } };
}

const RECOGNIZE = { seat: "outline", table: "outline" } as Record<Kind, string | undefined>;

/** The question put to the photo reader: one line for each part, with the only answers allowed. */
export function question(kind: Kind, name: string): string {
  const lines = partsOf(kind).map(([k, p]) => `"${k}" (${p.name}): ${Object.entries(p.options).map(([o, t]) => (o === t.toLowerCase() ? `"${o}"` : `"${o}" = ${t}`)).join(", ")}`);
  if (RECOGNIZE[kind]) lines.unshift(`"outline" (shape of the ${kind} seen from directly above): "rect" = square or rectangle, "barrel" = straight front with a rounded back, "round" = round or oval`);
  return `The photo shows a product sold as "${name.replace(/["\n]/g, " ").slice(0, 80)}". Look only at that ${KIND_NAMES[kind].toLowerCase()}, not at anything else in the photo. Describe how it is built by choosing the closest option for each part:\n${lines.join("\n")}\nReply with only a JSON object that has exactly these keys.`;
}

/** Turns an answer into a style, keeping only options that exist. Anything else falls back to `start`. */
export function readAnswer(kind: Kind, answer: unknown, start: Reading): Reading & { understood: number } {
  let data = answer;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data.slice(data.indexOf("{"), data.lastIndexOf("}") + 1));
    } catch {
      data = null;
    }
  }
  const o = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const base = start.style.kind === kind ? start.style : null;
  let understood = 0;
  const picked = partsOf(kind).map(([k, p]) => {
    const said = String(o[k] ?? "").trim().toLowerCase();
    if (Object.hasOwn(p.options, said)) { understood++; return [k, said]; }
    return [k, (base as Record<string, string> | null)?.[k] ?? Object.keys(p.options)[0]];
  });
  const seen = String(o.outline ?? "").toLowerCase();
  const outline = RECOGNIZE[kind] && Object.hasOwn(OUTLINES, seen) ? (seen as Outline) : start.outline;
  return { understood, style: tidyStyle({ kind, ...Object.fromEntries(picked) } as Style), ...(outline ? { outline } : {}) };
}

/** The choices that make sense for one part, given the others. */
export function optionsFor(s: Style, part: string): Options {
  if (s.kind === "seat" && s.back === "wrap" && part === "arms") return { square: "Level with the back", slope: "Sloping down" };
  return (PARTS[s.kind] as Record<string, Part>)[part].options;
}

/** Settles choices that can't go together. */
export function tidyStyle(s: Style): Style {
  if (s.kind !== "seat") return s;
  const out = { ...s };
  if (out.back === "none") { out.surface = "smooth"; if (out.body === "light" && out.arms !== "thin") out.arms = "none"; }
  // A wrapped back makes its own arms, either level with it or sloping down.
  if (out.back === "wrap" && out.arms !== "square" && out.arms !== "slope") out.arms = out.body === "full" ? "square" : "slope";
  if (out.body === "full" && !["solid", "curved", "wrap", "none"].includes(out.back)) out.back = "solid";
  if (out.body === "light" && ["plinth", "skirt"].includes(out.base)) out.base = "disc";
  if (out.body === "light" && out.surface === "cushions") out.surface = "smooth";
  return out;
}

/** The shape to store for an outline. A sectional or corner piece keeps its own. */
export function shapeFor(outline: Outline | undefined, now?: Shape): Shape | undefined {
  if (!outline || now?.kind === "sectional" || now?.kind === "corner") return now;
  return outline === "rect" ? (now ? { kind: "rect" } : undefined) : { kind: outline };
}
export const outlineOf = (s?: Shape): Outline | undefined => (!s || s.kind === "rect" ? "rect" : s.kind === "round" || s.kind === "barrel" ? s.kind : undefined);
