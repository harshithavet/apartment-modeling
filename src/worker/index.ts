import { loginPage, MIN_PASSWORD, sessionCookie, setupPage, signedIn } from "./auth.ts";
import type { Env } from "./plan.ts";
import { fetchPage } from "./product.ts";

export { FloorPlan } from "./plan.ts";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body, null, 2) + "\n", { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** Reads the body as text, or returns null once it passes `max` bytes. */
async function readBody(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of req.body) {
    size += chunk.byteLength;
    if (size > max) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const password = env.APP_PASSWORD ?? "";
  // Without a real password nothing is served, so a half-finished setup is never open to the public.
  if (password.length < MIN_PASSWORD) return html(setupPage, 503);

  const plan = env.PLAN.get(env.PLAN.idFromName("main"));

  if (path === "/login" && req.method === "POST") {
    const body = await readBody(req, 10_000);
    if (body === null) return json({ error: "too large" }, 413);
    const result = await plan.login(new URLSearchParams(body).get("password") ?? "");
    if (result === "blocked") return html(loginPage("Too many wrong passwords. Try again in 15 minutes."), 429);
    if (result === "wrong") return html(loginPage("That password isn't right."), 401);
    return new Response(null, { status: 303, headers: { location: "/", "set-cookie": await sessionCookie(password, url.protocol === "https:") } });
  }
  if (!(await signedIn(req, password))) {
    return path.startsWith("/api/") ? json({ error: "signed out" }, 401) : html(loginPage(), path === "/" ? 200 : 401);
  }
  if (path === "/login") return new Response(null, { status: 303, headers: { location: "/" } });

  if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);

  if (path === "/api/live") {
    if (req.headers.get("upgrade") !== "websocket") return json({ error: "expected a websocket" }, 426);
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== url.host) return json({ error: "forbidden origin" }, 403);
    return plan.fetch(req);
  }
  if (path === "/api/session") return json({ ok: true });
  if (path === "/api/backups") return json(await plan.backups());
  if (path === "/api/download") {
    const name = url.searchParams.get("backup");
    if (name !== null && !/^(before-restore|\d{4}-\d\d-\d\d)$/.test(name)) return json({ error: "no such copy" }, 404);
    const layout = name === null ? await plan.layout() : await plan.backup(name);
    if (!layout) return json({ error: "no such copy" }, 404);
    return json(layout, 200, { "content-disposition": `attachment; filename="apartment${name ? `-${name}` : ""}.json"` });
  }
  if ((path === "/api/op" || path === "/api/restore" || path === "/api/product") && req.method === "POST") {
    // Requiring JSON also stops forms on other sites from posting here.
    if (!req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "expected JSON" }, 415);
    const body = await readBody(req, path === "/api/restore" ? 1_000_000 : 100_000);
    if (body === null) return json({ error: "too large" }, 413);
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      return json({ error: "that isn't valid JSON" }, 400);
    }
    if (path === "/api/product") {
      const page = await fetchPage((input as { url?: unknown } | null)?.url, (u, init) => fetch(u, init));
      if (!page.ok) return json({ error: page.error }, page.status);
      // Plain text, so a store's page can never run as part of this app.
      return new Response(page.body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    }
    const saved = path === "/api/op" ? await plan.edit(input) : await plan.replace(input);
    return saved.ok ? json({ layout: saved.layout, item: saved.item }) : json({ error: saved.error }, saved.status);
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req, env) {
    const res = await handle(req, env);
    if (res.webSocket) return res;
    const out = new Response(res.body, res);
    const { host } = new URL(req.url);
    out.headers.set("content-security-policy", `default-src 'self'; connect-src 'self' wss://${host}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
    out.headers.set("x-content-type-options", "nosniff");
    out.headers.set("referrer-policy", "same-origin");
    out.headers.set("x-robots-tag", "noindex");
    return out;
  },
} satisfies ExportedHandler<Env>;
