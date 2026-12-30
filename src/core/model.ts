/** The largest 3D model file that can be stored. */
export const MAX_MODEL = 15_000_000;

/** Whether a file is a binary glTF 2 model, going by its first bytes. */
export const isModel = (b: Uint8Array): boolean =>
  b.length > 20 && b[0] === 0x67 && b[1] === 0x6c && b[2] === 0x54 && b[3] === 0x46 && b[4] === 2 && b[5] === 0 && b[6] === 0 && b[7] === 0;

/** Finds the link to a 3D model in a product page's HTML or data. The product's own usually comes first. */
export function modelLink(html: string, base: string): string | null {
  const text = html.replace(/\\u002f|\\\//gi, "/").replace(/&amp;|\\u0026/gi, "&");
  // Links in quotes only, so words such as "chair.glb" in a sentence don't count.
  for (const [, raw] of text.matchAll(/["'(\s=]((?:https?:)?\/{1,2}[^"'\s<>\\()]{1,900}?\.glb(?:\?[^"'\s<>\\()]{0,600})?)(?=["'\s<>\\()])/gi)) {
    try {
      const url = new URL(raw, base);
      url.protocol = "https:";
      return url.href;
    } catch { /* not an address after all */ }
  }
  return null;
}

type Size = { width: number; depth: number };
/** Quarter turns that make a model fit the stated width and depth without squashing it. */
export function modelTurn(model: Size, want: Size): 0 | 90 {
  const off = (w: number, d: number) => Math.abs(Math.log(w / d / (want.width / want.depth)));
  return off(model.depth, model.width) + 0.15 < off(model.width, model.depth) ? 90 : 0;
}
