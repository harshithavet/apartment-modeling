/** A picture found on a product page, with what is known about it. */
export type PhotoLink = {
  url: string;
  alt: string;
  /** Ids, classes and tag names of the elements around it. */
  around: string;
  /** Named as the product's picture in the page's own data. */
  main?: boolean;
};

const SKIP = /logo|icon|sprite|badge|payment|placeholder|avatar|banner|swatch-?chart|size-?chart|\.svg|\.gif/i;
const GALLERY = /gallery|zoom|swiper|carousel|product[-_ ]?(?:media|image|photo|single)|pdp/i;
const ELSEWHERE = /\b(?:header|footer|nav|menu)\b|related|recommend|similar|upsell|also|recently|collection|review|instagram|bundle/i;

/** The address of the full picture, whichever size the page happens to link to. */
export function fullSize(raw: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  url.protocol = "https:";
  url.hash = "";
  // Shopify adds the size to the file's name or as a width.
  if (/\/cdn\/shop\/|cdn\.shopify\.com/.test(url.href)) {
    url.pathname = url.pathname.replace(/_(?:\d+x\d*|x\d+|pico|icon|thumb|small|compact|medium|large|grande|master)(?:_crop_\w+)?(?=(?:@\dx)?\.\w+$)/i, "");
    for (const k of ["width", "height", "crop"]) url.searchParams.delete(k);
  }
  return url.href;
}

const stem = (url: string) => decodeURIComponent(new URL(url).pathname.split("/").pop()!).replace(/\.\w+$/, "").toLowerCase();
const shared = (a: string, b: string) => {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
};

/** Picks this product's own pictures out of everything on the page, best first. */
export function pickPhotos(links: PhotoLink[], base: string, name: string, most = 10): string[] {
  const words = name.toLowerCase().match(/[a-z]{4,}/g)?.slice(0, 3) ?? [];
  const found = new Map<string, { score: number; at: number; main: boolean }>();
  links.forEach((l, at) => {
    const url = fullSize(l.url, base);
    if (!url || SKIP.test(url)) return;
    const alt = l.alt.toLowerCase();
    let score = l.main ? 6 : 0;
    if (GALLERY.test(l.around)) score += 2;
    if (words.length && words.every((w) => alt.includes(w))) score += 2;
    if (!l.main && ELSEWHERE.test(l.around)) score -= 5;
    const known = found.get(url);
    if (known) known.score = Math.max(known.score, score);
    else found.set(url, { score, at, main: !!l.main });
  });
  // Pictures of one product are usually named alike.
  const mains = [...found].filter(([, f]) => f.main).map(([url]) => stem(url));
  return [...found]
    .map(([url, f]) => ({ url, at: f.at, main: f.main, score: f.score + (mains.some((m) => shared(m, stem(url)) >= Math.max(5, m.length * 0.5)) ? 3 : 0) }))
    .filter((f) => f.score >= (mains.length ? 3 : 2))
    .sort((a, b) => Number(b.main) - Number(a.main) || a.at - b.at)
    .slice(0, most)
    .map((f) => f.url);
}
