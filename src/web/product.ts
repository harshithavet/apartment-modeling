import { findSizes, readStructured, type Size } from "../core/product.ts";

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"]);
const INLINE = new Set(["A", "ABBR", "B", "BDI", "EM", "FONT", "I", "LABEL", "MARK", "SMALL", "SPAN", "STRONG", "SUP", "U"]);

function textOf(node: Node, out: string[]) {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out.push(child.textContent!.replace(/\s+/g, " "));
    else if (child instanceof Element && !SKIP.has(child.tagName.toUpperCase())) {
      const edge = INLINE.has(child.tagName) ? " " : "\n";
      out.push(edge);
      textOf(child, out);
      out.push(edge);
    }
  }
}

/** Finds the name and possible sizes in a page's HTML. Nothing in it runs or loads. */
export function readProduct(html: string): { name: string; sizes: Size[]; text: string } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const structured = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => {
    try {
      return readStructured(JSON.parse(s.textContent!));
    } catch {
      return { sizes: [] }; // stores do publish broken data
    }
  });
  const out: string[] = [];
  if (doc.body) textOf(doc.body, out);
  const meta = (p: string) => doc.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.getAttribute("content") ?? "";
  let text = [meta("description"), meta("og:description"), out.join("")].join("\n");
  let sizes = [...structured.flatMap((s) => s.sizes), ...findSizes(text)];
  if (!sizes.length) {
    // Some stores keep the specs only in the data their scripts load from.
    const data = [...doc.querySelectorAll("script:not([src])")].map((s) => s.textContent!).join("\n").slice(0, 3_000_000);
    text = data.replace(/\\+u0022|\\+"/gi, "″").replace(/\\+n|<[^>]{0,200}>/g, "\n").replace(/"/g, " ");
    sizes = findSizes(text);
  }
  sizes.sort((a, b) => b.score - a.score);
  const named = structured.map((s) => s.name).find(Boolean) ?? (meta("og:title") || doc.querySelector("h1")?.textContent || doc.title);
  return {
    name: cleanName(named),
    sizes: sizes.filter((s, i) => sizes.findIndex((o) => o.width === s.width && o.depth === s.depth) === i).slice(0, 6),
    text,
  };
}

/** Drops the store's name and undoes a second round of HTML escaping, which stores often leave in. */
export function cleanName(raw: string): string {
  const name = new DOMParser().parseFromString(raw, "text/html").documentElement.textContent!;
  return name.replace(/\s+/g, " ").split(/ [|–—] /)[0].trim().slice(0, 80);
}
