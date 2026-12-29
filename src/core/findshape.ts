import { LEN, inches, tidyText, type Size } from "./product.ts";
import type { Shape } from "./schema.ts";
import { shapeProblem, typicalShape } from "./shape.ts";

export type FoundShape = {
  shape: Shape;
  /** Usually the size given, but corrected if the pieces show it was wrong. */
  width: number;
  depth: number;
  /** "page" means the numbers were printed. "estimate" means typical sizes were filled in. */
  from: "page" | "estimate";
  /** False if the page didn't say which side the long part is on. */
  sideKnown: boolean;
};

type Side = "left" | "right";
type Piece = { name: string; side: Side | null; width: number; depth: number };

const ROW = new RegExp(
  String.raw`(?<![\d./])(${LEN})\s?W(?:ide|idth)?\b\.?\s?x?\s?(${LEN})\s?D(?:eep|epth)?\b` +
  String.raw`|\bwidth\s?:?\s?(${LEN})[\s,;x]{0,3}(?:height\s?:?\s?${LEN}[\s,;x]{0,3})?depth\s?:?\s?(${LEN})`, "gi");
const PIECE = /sofa|loveseat|chaise|corner|armless|chair|wedge|cuddler|console|recliner|return|desk|bridge|section/i;
const ARM = /return|chaise|bridge/i;

const sideIn = (s: string): Side | null => {
  const l = /\bleft\b|\bLAF\b|\bLHF\b/i.test(s);
  const r = /\bright\b|\bRAF\b|\bRHF\b/i.test(s);
  return l === r ? null : l ? "left" : "right";
};

/** The separate pieces a page lists, such as "Right Arm Facing Chaise 34"W x 90"D". */
function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let end = 0;
  for (const m of text.matchAll(ROW)) {
    const lines = text.slice(Math.max(end, m.index - 120), m.index).split("\n").map((l) => l.trim()).filter((l) => /[a-z]/i.test(l) && !/^dimensions?:?$/i.test(l));
    end = m.index + m[0].length;
    const name = lines.pop() ?? "";
    if (!PIECE.test(name) || /overall|ottoman|packag|carton|\bbox/i.test(name) || (/\bseat\b|cushion/i.test(name) && !/facing|armless|sofa|chaise/i.test(name))) continue;
    const [width, depth] = inches([m[1] ?? m[3], m[2] ?? m[4]]);
    const piece = { name, side: sideIn(name), width, depth };
    if (!out.some((p) => p.name === name && p.width === width && p.depth === depth)) out.push(piece);
  }
  return out.slice(0, 8);
}

type Role = { across: number; arm?: { width: number; length: number }; back?: number };

/** Works out how the pieces fit together so they add up to the overall size. */
function assemble(list: Piece[], size: Size, loose: Side): Omit<FoundShape, "from" | "sideKnown"> | null {
  const slots: Partial<Record<Side, Piece>> = {};
  const middle: Piece[] = [];
  for (const p of list) if (p.side && !slots[p.side]) slots[p.side] = p; else if (p.side) return null;
  const other = loose === "left" ? "right" : "left";
  for (const p of list) {
    if (p.side) continue;
    const free = !slots[loose] ? loose : !slots[other] ? other : null;
    if (ARM.test(p.name) && free) slots[free] = p;
    else middle.push(p);
  }
  const roles = (p?: Piece): Role[] => (p ? [
    { across: p.width, back: p.depth },
    { across: p.width, arm: { width: p.width, length: p.depth } },
    { across: p.depth, arm: { width: p.depth, length: p.width } },
    { across: 0, arm: { width: p.depth, length: NaN } }, // joins the front of the corner; length worked out below
  ] : [{ across: 0 }]);

  let best: { error: number; found: Omit<FoundShape, "from" | "sideKnown"> } | null = null;
  for (const l of roles(slots.left)) for (const r of roles(slots.right)) {
    if (!l.arm && !r.arm) continue;
    const backs = [l.back, r.back, ...middle.map((p) => p.depth)].filter((n) => n !== undefined);
    // Pieces along the back should be about equally deep.
    if (!backs.length || Math.max(...backs) - Math.min(...backs) > 6) continue;
    const back = Math.max(...backs);
    const across = l.across + r.across + middle.reduce((n, p) => n + p.width, 0);
    const arm = (role: Role, p?: Piece) => role.arm && { width: role.arm.width, length: Number.isNaN(role.arm.length) ? back + p!.width : role.arm.length };
    const left = arm(l, slots.left);
    const right = arm(r, slots.right);
    const longest = Math.max(left?.length ?? 0, right?.length ?? 0);
    // Desks are often listed with the desk's own depth instead of the whole L's.
    const depthWrong = Math.abs(size.depth - back) <= 1 && list.some((p) => /return|bridge/i.test(p.name));
    const error = Math.abs(across - size.width) + (depthWrong ? 0 : Math.abs(longest - size.depth));
    if (Math.abs(across - size.width) > 3 || (!depthWrong && Math.abs(longest - size.depth) > 3)) continue;
    const depth = depthWrong ? longest : size.depth;
    const trim = (a?: { width: number; length: number }) => a && (longest - a.length < 0.5 ? { width: a.width } : a);
    const shape: Shape = { kind: "sectional", back, ...(left ? { left: trim(left) } : {}), ...(right ? { right: trim(right) } : {}) };
    const found = { shape, width: size.width, depth };
    if (!shapeProblem(found) && (!best || error < best.error)) best = { error, found };
  }
  return best && best.found;
}

/** Finds a shape other than a plain rectangle, or returns null. */
export function findShape(name: string, raw: string, size: Size): FoundShape | null {
  const text = tidyText(raw);
  const { width, depth } = size;
  // Pages often list both directions as options, which settles nothing.
  const facing = [...text.matchAll(/\b(left|right)[ -](?:arm[ -]|hand[ -])?facing\b/gi)].map((m) => m[1].toLowerCase());
  const stated = sideIn(name) ?? (new Set(facing).size === 1 ? (facing[0] as Side) : null);

  // The overall size often sits right under the product's own name.
  const list = pieces(text).filter((p) => p.width !== width || p.depth !== depth);
  if (list.length > 1) {
    const made = assemble(list, size, stated ?? "right");
    if (made) return { ...made, from: "page", sideKnown: stated !== null || list.some((p) => p.side) };
  }

  if (size.round || (/\bround\b/i.test(name) && Math.abs(width - depth) <= 1)) return { shape: { kind: "round" }, width, depth, from: "page", sideKnown: true };

  const desk = /desk|workstation/i.test(name);
  const lDesk = desk && (/\bL[ -]?(?:shaped?|desk|workstation)\b/i.test(name) || /\bL[ -]shaped?\b/i.test(text));
  const estimate = (shape: Shape, sideKnown: boolean): FoundShape | null => (shapeProblem({ width, depth, shape }) ? null : { shape, width, depth, from: "estimate", sideKnown });
  if (lDesk || (!desk && /sectional|\bchaise\b/i.test(name) && !/chaise lounge|ottoman|cover/i.test(name) && width >= 70 && depth >= 50)) {
    const shape = typicalShape("l", width, depth, desk);
    if (stated === "left" && shape.kind === "sectional") return estimate({ kind: "sectional", back: shape.back, left: shape.right }, true);
    return estimate(shape, stated !== null);
  }
  if (/\bcorner\b/i.test(name) && /desk|table|cabinet|vanity|tv|shel|book/i.test(name) && Math.abs(width - depth) < width * 0.35) {
    return estimate(typicalShape("corner", width, depth), true);
  }
  return null;
}

/** Numbers that could be sizes, for drawings that don't say which is which. */
export const looseSizes = (raw: string): number[] =>
  [...new Set([...tidyText(raw).matchAll(/(?<![\d.$/])(\d{2,3}(?:\.\d{1,2})?)(?![\d%]|\.\d)/g)].map((m) => Number(m[1])))].filter((n) => n >= 10 && n <= 200).sort((a, b) => b - a).slice(0, 10);
