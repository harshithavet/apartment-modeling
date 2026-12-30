import { findShape, looseSizes, type FoundShape } from "../core/findshape.ts";
import { findSizes, presetFor, type Size } from "../core/product.ts";
import type { Item } from "../core/schema.ts";
import { bookmark, takeSent } from "./bookmark.ts";
import { openPicture } from "./picture.ts";
import { cleanName, readProduct } from "./product.ts";
import { fmt } from "./render.ts";
import { createShapeEditor } from "./shape.ts";

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const input = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;
const describe = (s: Size) => `${fmt(s.width)} W × ${fmt(s.depth)} D${s.height ? ` × ${fmt(s.height)} H` : ""}`;

/** Adds pieces from a store by link, bookmark, screenshot or pasted text. Nothing is added until confirmed. */
export function createStoreImport(add: (item: Omit<Item, "id" | "x" | "y" | "rotation">) => Promise<boolean>) {
  const linkForm = $<HTMLFormElement>("#link-form");
  const found = $<HTMLFormElement>("#found");
  const others = $<HTMLDetailsElement>("#other-ways");
  const paste = $<HTMLTextAreaElement>("#paste textarea");
  const choices = $<HTMLSelectElement>("#choices select");
  const status = $("#link-status");
  const say = (text: string) => { status.textContent = text; status.hidden = !text; };

  let sizes: Size[] = [];
  let pageText = "";
  let productUrl = "";
  const shape = createShapeEditor($("#found-shape"), { desk: () => /desk/i.test(input(found, "label").value) });
  const size = () => ({ width: input(found, "width").valueAsNumber || 0, depth: input(found, "depth").valueAsNumber || 0 });

  function shapeNote(f: FoundShape): string {
    if (f.shape.kind === "round") return "";
    const side = f.sideKnown ? "" : " The page doesn't say which side, so flip it if needed.";
    return (f.from === "page" ? "Worked out from the pieces listed on the page." : "Estimated: the inner sizes weren't found, so check these against the product.") + side;
  }

  function use(s?: Size) {
    const f = s ? findShape(input(found, "label").value, pageText, s) : null;
    const dims = f ?? s;
    input(found, "width").value = dims ? fmt(dims.width) : "";
    input(found, "depth").value = dims ? fmt(dims.depth) : "";
    if (s?.source) input(found, "height").value = s.height && s.height <= 120 ? fmt(s.height) : "";
    shape.set(size(), f?.shape, f ? shapeNote(f) : "");
  }

  function offer(name: string, text: string, list: Size[], loose: number[] = []) {
    sizes = list;
    pageText = text;
    if (name) input(found, "label").value = name;
    choices.replaceChildren(...list.map((s, i) => new Option(describe(s), String(i))));
    $("#choices").hidden = list.length < 2;
    $("#loose").replaceChildren(...loose.map((n) => new Option(String(n))));
    found.hidden = false;
    use(list[0]);
  }
  choices.onchange = () => use(sizes[Number(choices.value)]);
  // A name typed in later, such as "corner desk", can still suggest a shape.
  input(found, "label").addEventListener("input", () => {
    const { width, depth } = size();
    if (!width || !depth || shape.get()) return;
    const guess = { width, depth, source: "", score: 0 };
    if (findShape(input(found, "label").value, pageText, guess)) use(guess);
  });
  for (const name of ["width", "depth"]) input(found, name).addEventListener("input", () => shape.resize(size()));

  function reset() {
    linkForm.reset();
    found.reset();
    found.hidden = true;
    paste.value = "";
    productUrl = pageText = "";
    sizes = [];
  }

  function trouble(problem: string) {
    say(`${problem} Try one of the other ways below, or type the size in.`);
    others.open = true;
    offer("", "", []);
  }

  linkForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = input(linkForm, "url").value.trim();
    const button = $<HTMLButtonElement>("#find");
    reset();
    input(linkForm, "url").value = url;
    button.disabled = true;
    say("Reading the page…");
    try {
      const res = await fetch("/api/product", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
      if (res.status === 401) location.reload();
      if (!res.ok) trouble((await res.json()).error);
      else {
        const product = readProduct(await res.text());
        if (product.sizes.length) {
          offer(product.name, product.text, product.sizes);
          say(`The page says: ${product.sizes[0].source}. Check it before adding.`);
        } else trouble("The store sent back a page without any sizes on it.");
      }
    } catch {
      trouble("The page couldn't be read.");
    }
    if (/^https:\/\//i.test(url)) productUrl = url;
    button.disabled = false;
  });

  // ---------- other ways ----------
  /** Uses text from anywhere. Keeps a name that is already filled in. */
  function readFrom(text: string, name: string, source: string): boolean {
    const list = findSizes(text);
    const loose = list.length ? [] : looseSizes(text);
    if (!list.length && !loose.length) return false;
    offer(name || input(found, "label").value, text, list, loose);
    say(list.length ? `${source} says: ${list[0].source}. Check it before adding.`
      : `${source} has these numbers, but not which is which: ${loose.join(", ")}. Fill in the overall width and depth.`);
    return true;
  }

  paste.addEventListener("input", () => {
    if (!paste.value.trim()) return;
    if (!readFrom(paste.value, "", "The text")) { offer("", paste.value, []); say("No sizes found in that text. Type the size in below."); }
  });

  const button = $<HTMLButtonElement>("#shot");
  const file = $<HTMLInputElement>("#shot-file");
  async function readShot(image: File) {
    button.disabled = true;
    say("Reading the screenshot…");
    try {
      const { readText } = await import("./ocr.ts");
      // Inch marks are often misread as other small marks, and spaces get lost.
      const text = (await readText(await openPicture(image))).replace(/(\d)\s?(?:[°*“”„]|''|‘‘|’’)/g, '$1"').replace(/([WDHL])x(?=\s?\d)/gi, "$1 x ");
      if (!readFrom(text, "", "The screenshot")) {
        offer("", text, []);
        say("No sizes could be read from that screenshot. Try a closer one, or type the size in below.");
      }
    } catch (e) {
      say((e as Error).message);
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = () => file.click();
  file.addEventListener("change", () => {
    const image = file.files?.[0];
    file.value = "";
    if (image) void readShot(image);
  });
  addEventListener("paste", (e) => {
    const image = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!image || $("#palette").hidden || button.disabled) return;
    e.preventDefault();
    void readShot(image);
  });

  const mark = $<HTMLAnchorElement>("#bookmark");
  mark.href = bookmark(location.origin);
  mark.onclick = (e) => { e.preventDefault(); say("Drag that button up to your bookmarks bar. Then click it there while you're on a product page."); };

  function receive() {
    const sent = takeSent();
    if (!sent) return;
    reset();
    productUrl = sent.url;
    const name = cleanName(sent.title);
    if (!readFrom(sent.text, name, "The page")) {
      offer(name, sent.text, []);
      say("No sizes were found on that page. Open its dimensions section and try again, or type the size in.");
    }
    found.scrollIntoView({ block: "center" });
  }
  addEventListener("hashchange", receive);
  receive();

  found.addEventListener("submit", async (e) => {
    e.preventDefault();
    const label = input(found, "label").value.trim();
    if (!label) return;
    const preset = presetFor(label);
    const s = shape.get();
    const height = input(found, "height").valueAsNumber;
    const ok = await add({
      type: preset?.type ?? "piece", label, layer: preset?.layer ?? "standing", ...size(),
      ...(productUrl ? { url: productUrl } : {}), ...(s ? { shape: s } : {}), ...(height > 0 ? { height } : {}),
    });
    if (!ok) return;
    reset();
    say(`Added ${label}. It's also in My furniture.`);
  });
}
