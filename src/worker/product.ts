const MAX_BYTES = 6_000_000;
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

export type Page = { ok: true; body: ReadableStream<Uint8Array> } | { ok: false; status: number; error: string };

/** Downloads a product page. The browser looks for the size, which keeps this within the free CPU limit. */
export async function fetchPage(link: unknown, get: (url: string, init: RequestInit) => Promise<Response>): Promise<Page> {
  let url = publicUrl(link);
  if (!url) return { ok: false, status: 400, error: "That doesn't look like a link to a web page." };
  const signal = AbortSignal.timeout(15_000);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await get(url.href, {
        redirect: "manual", signal,
        headers: { accept: "text/html", "accept-language": "en-US,en", "user-agent": "Mozilla/5.0 (compatible; FloorPlanLinkReader/1.0)" },
      });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        await res.body?.cancel();
        url = publicUrl(next, url);
        if (!url) return { ok: false, status: 502, error: "That link leads somewhere the app won't open." };
        continue;
      }
      const refuse = async (error: string): Promise<Page> => {
        await res.body?.cancel();
        return { ok: false, status: 502, error };
      };
      if (res.status === 404 || res.status === 410) return refuse("The store says that page doesn't exist.");
      if (!res.ok || !res.body) return refuse(`This store blocks apps from reading its pages (code ${res.status}).`);
      if (!res.headers.get("content-type")?.includes("html")) return refuse("That link isn't a web page.");
      let size = 0;
      const cap = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          size += chunk.byteLength;
          if (size > MAX_BYTES) out.terminate();
          else out.enqueue(chunk);
        },
      });
      return { ok: true, body: res.body.pipeThrough(cap) };
    }
    return { ok: false, status: 502, error: "That link redirects too many times." };
  } catch {
    return { ok: false, status: 502, error: "The store's site didn't respond." };
  }
}
