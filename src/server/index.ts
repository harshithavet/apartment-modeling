import { watch } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from "node:http";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Layout } from "../core/schema.ts";
import { blankLayout, commit, ConflictError, load } from "../core/store.ts";
import { createAuth, loginPage } from "./auth.ts";
import { backup } from "./backup.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const file = resolve(process.env.APARTMENT_FILE ?? join(root, "apartment.json"));
const port = Number(process.env.PORT ?? 5173);

// Hosted mode is reachable from the internet, so it never runs without a password.
const hosted = process.env.NODE_ENV === "production";
const password = process.env.APP_PASSWORD ?? "";
if (hosted && password.length < 12) {
  console.error("Set APP_PASSWORD to at least 12 characters.");
  process.exit(1);
}
const auth = hosted ? createAuth(password) : null;

// Create a blank canvas on first run, never touching an existing file.
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(blankLayout(), null, 2) + "\n", { flag: "wx" }).catch((e) => {
  if (e.code !== "EEXIST") throw e;
});

// ---------- layout state ----------
// `seq` lets the browser discard a response that is older than what it has.
let state: { seq: number; layout: Layout | null; error: string | null } = { seq: 0, layout: null, error: null };
const clients = new Set<ServerResponse>();

let reloading: Promise<void> = Promise.resolve();
const reload = () => (reloading = reloading.then(async () => {
  let { layout } = state;
  let error: string | null = null;
  try {
    layout = await load(file);
  } catch (e) {
    error = `${basename(file)} can't be read, showing the last good version. ${(e as Error).message}`;
  }
  if (error === state.error && JSON.stringify(layout) === JSON.stringify(state.layout)) return;
  state = { seq: state.seq + 1, layout, error };
  for (const c of clients) c.write(`data: ${JSON.stringify(state)}\n\n`);
  if (hosted && layout && !error) {
    await backup(join(dirname(file), "backups"), layout).catch((e) => console.error("Backup failed:", e));
  }
}));

await reload();
// Watch the directory because atomic writes replace the file itself.
let timer: NodeJS.Timeout | undefined;
watch(dirname(file), (_event, name) => {
  if (name && name !== basename(file)) return;
  clearTimeout(timer);
  timer = setTimeout(reload, 50);
});
// Proxies close connections that stay silent.
setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 25_000).unref();

// ---------- requests ----------
class TooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 100_000) throw new TooLarge("too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };

/** Serves the built page from memory, so a request can never reach other files. */
async function builtPages(): Promise<RequestListener> {
  const dist = join(root, "dist");
  const pages = new Map<string, { type: string; body: Buffer }>();
  for (const f of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const path = join(f.parentPath, f.name);
    pages.set("/" + relative(dist, path).split(sep).join("/"), { type: TYPES[extname(path)] ?? "application/octet-stream", body: await readFile(path) });
  }
  const index = pages.get("/index.html");
  if (!index) throw new Error("dist/index.html is missing; run npm run build");
  pages.set("/", index);
  return (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const page = pages.get(path);
    if (!page) return void res.writeHead(404).end("Not found");
    const cache = path.startsWith("/assets/") ? "private, max-age=31536000, immutable" : "no-cache";
    res.writeHead(200, { "content-type": page.type, "cache-control": cache }).end(page.body);
  };
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    const status = e instanceof TooLarge ? 413 : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) res.writeHead(status, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify({ error: status === 413 ? "too large" : "server error" }));
  });
});

async function handle(req: IncomingMessage, res: ServerResponse) {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
  };
  const path = (req.url ?? "/").split("?")[0];

  if (auth) {
    res.setHeader("content-security-policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-robots-tag", "noindex");
    if (path === "/healthz") return json(200, { ok: true });
    const page = (status: number, error = "") =>
      void res.writeHead(status, { "content-type": TYPES[".html"], "cache-control": "no-store" }).end(loginPage(error));
    if (path === "/login" && req.method === "POST") {
      const guess = new URLSearchParams(await readBody(req)).get("password") ?? "";
      if (auth.blocked()) return page(429, "Too many wrong passwords. Try again in 15 minutes.");
      if (!auth.check(guess)) return page(401, "That password isn't right.");
      return void res.writeHead(303, { location: "/", "set-cookie": auth.cookie() }).end();
    }
    if (!auth.signedIn(req)) return path.startsWith("/api/") ? json(401, { error: "signed out" }) : page(path === "/" ? 200 : 401);
    if (path === "/login") return void res.writeHead(303, { location: "/" }).end();
  } else if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) {
    // Other websites must not reach a local server through the user's browser.
    return json(403, { error: "forbidden host" });
  }

  if (path === "/api/session") return json(200, { ok: true });
  if (path === "/api/download") {
    if (!state.layout) return json(503, { error: "no readable layout" });
    res.writeHead(200, { "content-type": "application/json", "content-disposition": 'attachment; filename="apartment.json"', "cache-control": "no-store" });
    return void res.end(JSON.stringify(state.layout, null, 2) + "\n");
  }
  if (path === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "x-accel-buffering": "no" });
    res.write(`data: ${JSON.stringify(state)}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (path === "/api/op" && req.method === "POST") {
    // Requiring JSON also stops forms on other sites from posting here.
    if (!req.headers["content-type"]?.startsWith("application/json")) return json(415, { error: "expected JSON" });
    const body = await readBody(req);
    try {
      const { item } = await commit(file, JSON.parse(body));
      await reload();
      return json(200, { item, state });
    } catch (e) {
      return json(e instanceof ConflictError ? 409 : 400, { error: (e as Error).message });
    }
  }
  if (path.startsWith("/api/")) return json(404, { error: "not found" });
  pages(req, res);
}

async function devPages(): Promise<RequestListener> {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    root: join(root, "src/web"),
    configFile: false,
    appType: "spa",
    cacheDir: join(root, "node_modules/.vite"),
    server: { middlewareMode: true, hmr: { server }, fs: { allow: [root] } },
  });
  return vite.middlewares;
}

const pages = hosted ? await builtPages() : await devPages();
server.listen(port, hosted ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`Floor plan: ${hosted ? `port ${port}` : `http://localhost:${port}`}\nEditing:    ${file}`);
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    for (const c of clients) c.end();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
