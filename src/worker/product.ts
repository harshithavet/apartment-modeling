import { MAX_MODEL } from "../core/model.ts";

const MAX_REDIRECTS = 5;

/** Returns the link if it is an ordinary public web address, otherwise null. */
export function publicUrl(raw: unknown, base?: URL): URL | null {
  if (typeof raw !== "string" || raw.length > 4000) return null;
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const named = /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host) && !/\.(local|localhost|internal|lan|home|corp|test|arpa)$/.test(host);
  if (!named || url.port || url.username || url.password) return null;
  if (url.protocol === "http:") url.protocol = "https:";
  return url.protocol === "https:" ? url : null;
}

export type Download = { ok: true; body: ReadableStream<Uint8Array>; type: string } | { ok: false; status: number; error: string };
type Get = (url: string, init: RequestInit) => Promise<Response>;

type Kind = {
  accept: string;
  types: RegExp;
  most: number;
  /** Whether the start of something too long is still useful. */
  partial: boolean;
  errors: { invalid: string; missing: string; blocked: string; wrong: string };
};

const PAGE: Kind = {
  accept: "text/html", types: /html/, most: 6_000_000, partial: true,
  errors: {
    invalid: "That doesn't look like a link to a web page.", missing: "The store says that page doesn't exist.",
    blocked: "This store blocks apps from reading its pages", wrong: "That link isn't a web page.",
  },
};
const PHOTO: Kind = {
  accept: "image/avif,image/webp,image/jpeg,image/png", types: /^image\/(?:jpeg|jpg|png|webp|avif)\b/, most: 10_000_000, partial: false,
  errors: { invalid: "That isn't a link to a photo.", missing: "That photo is gone.", blocked: "The store blocks its photos", wrong: "That link isn't a photo." },
};

const MODEL: Kind = {
  accept: "model/gltf-binary,application/octet-stream", types: /^(?:model\/|application\/(?:octet-stream|x-binary|gltf)|binary\/octet-stream)/, most: MAX_MODEL, partial: false,
  errors: { invalid: "That isn't a link to a 3D model.", missing: "That 3D model is gone.", blocked: "The store blocks its 3D models", wrong: "That link isn't a 3D model." },
};

/** Downloads from a public address. The browser does the reading, which keeps this within the free CPU limit. */
async function download(link: unknown, get: Get, kind: Kind): Promise<Download> {
  let url = publicUrl(link);
  if (!url) return { ok: false, status: 400, error: kind.errors.invalid };
  const signal = AbortSignal.timeout(15_000);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await get(url.href, {
        redirect: "manual", signal,
        headers: { accept: kind.accept, "accept-language": "en-US,en", "user-agent": "Mozilla/5.0 (compatible; FloorPlanLinkReader/1.0)" },
      });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        await res.body?.cancel();
        url = publicUrl(next, url);
        if (!url) return { ok: false, status: 502, error: "That link leads somewhere the app won't open." };
        continue;
      }
      const refuse = async (error: string): Promise<Download> => {
        await res.body?.cancel();
        return { ok: false, status: 502, error };
      };
      if (res.status === 404 || res.status === 410) return refuse(kind.errors.missing);
      if (!res.ok || !res.body) return refuse(`${kind.errors.blocked} (code ${res.status}).`);
      const type = res.headers.get("content-type")?.toLowerCase() ?? "";
      if (!kind.types.test(type)) return refuse(kind.errors.wrong);
      let size = 0;
      const cap = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          size += chunk.byteLength;
          if (size <= kind.most) out.enqueue(chunk);
          else if (kind.partial) out.terminate();
          else out.error(new Error("too large"));
        },
      });
      return { ok: true, body: res.body.pipeThrough(cap), type: type.split(";")[0].trim() };
    }
    return { ok: false, status: 502, error: "That link redirects too many times." };
  } catch {
    return { ok: false, status: 502, error: "The store's site didn't respond." };
  }
}

export const fetchPage = (link: unknown, get: Get) => download(link, get, PAGE);
export const fetchModel = (link: unknown, get: Get) => download(link, get, MODEL);
export const fetchPhoto = (link: unknown, get: Get) => download(link, get, PHOTO);
