import { modelLink } from "../core/model.ts";
import { pickPhotos, type PhotoLink } from "../core/photos.ts";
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

/** Every picture a page refers to, with the names of the elements around it. */
function photoLinks(doc: Document): PhotoLink[] {
  return [...doc.querySelectorAll("img, source, [data-zoom], [data-zoom-image], a[href*='.jpg']")].flatMap((e) => {
    const names: string[] = [];
    for (let p: Element | null = e, n = 0; p && p !== doc.body && n < 7; p = p.parentElement, n++) names.push(p.tagName, p.id, p.getAttribute("class") ?? "");
    const set = e.getAttribute("srcset") ?? e.getAttribute("data-srcset") ?? "";
    const urls = [e.getAttribute("data-zoom"), e.getAttribute("data-zoom-image"), e.getAttribute("href"), e.getAttribute("data-src"), e.getAttribute("src"), set.split(/,\s+/).pop()!.trim().split(/\s/)[0]];
    // The first usable address is enough: the others are the same picture in other sizes.
    const url = urls.find((u) => u && !u.startsWith("data:"));
    return url ? [{ url, alt: e.getAttribute("alt") ?? "", around: names.join(" ").toLowerCase() }] : [];
  });
}

export type Product = { name: string; sizes: Size[]; text: string; photos: string[]; about: string; model: string | null };

/** Finds the name and possible sizes in a page's HTML. Nothing in it runs or loads. */
export function readProduct(html: string, link = "https://store.example"): Product {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const structured = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => {
    try {
      return readStructured(JSON.parse(s.textContent!));
    } catch {
      return { name: undefined, sizes: [], photos: [], about: "" }; // stores do publish broken data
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
  const name = cleanName(named);
  const main = [structured.find((s) => s.photos.length)?.photos ?? [], meta("og:image:secure_url") || meta("og:image"), meta("twitter:image")].flat().filter(Boolean);
  const links = [...main.map((url) => ({ url, alt: "", around: "", main: true })), ...photoLinks(doc)];
  return {
    name,
    photos: pickPhotos(links, link, name),
    model: modelLink(html, link),
    about: [structured.find((s) => s.about)?.about ?? "", meta("og:description"), meta("description")].join("\n"),
    sizes: sizes.filter((s, i) => sizes.findIndex((o) => o.width === s.width && o.depth === s.depth) === i).slice(0, 6),
    text,
  };
}

/** Drops the store's name and undoes a second round of HTML escaping, which stores often leave in. */
export function cleanName(raw: string): string {
  const name = new DOMParser().parseFromString(raw, "text/html").documentElement.textContent!;
  return name.replace(/\s+/g, " ").split(/ [|–—] /)[0].trim().slice(0, 80);
}
