import { watch } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createVite } from "vite";
import type { Layout } from "../core/schema.ts";
import { blankLayout, commit, ConflictError, load } from "../core/store.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const file = resolve(process.env.APARTMENT_FILE ?? resolve(root, "apartment.json"));
const port = Number(process.env.PORT ?? 5173);

// Create a blank canvas on first run, never touching an existing file.
await writeFile(file, JSON.stringify(blankLayout(), null, 2) + "\n", { flag: "wx" }).catch((e) => {
  if (e.code !== "EEXIST") throw e;
});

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
}));

await reload();
// Watch the directory because atomic writes replace the file itself.
let timer: NodeJS.Timeout | undefined;
watch(dirname(file), (_event, name) => {
  if (name && name !== basename(file)) return;
  clearTimeout(timer);
  timer = setTimeout(reload, 50);
});

const server = createServer(async (req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  };
  // Other websites must not reach this server through the user's browser.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) return json(403, { error: "forbidden host" });

  if (req.url === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(`data: ${JSON.stringify(state)}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (req.url === "/api/op" && req.method === "POST") {
    if (!req.headers["content-type"]?.startsWith("application/json")) return json(415, { error: "expected JSON" });
    try {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 100_000) return json(413, { error: "too large" });
      }
      const { item } = await commit(file, JSON.parse(body));
      await reload();
      return json(200, { item, state });
    } catch (e) {
      return json(e instanceof ConflictError ? 409 : 400, { error: (e as Error).message });
    }
  }
  vite.middlewares(req, res);
});

const vite = await createVite({
  root: resolve(root, "src/web"),
  configFile: false,
  appType: "spa",
  cacheDir: resolve(root, "node_modules/.vite"),
  server: { middlewareMode: true, hmr: { server }, fs: { allow: [root] } },
});

server.listen(port, "127.0.0.1", () => console.log(`Floor plan: http://localhost:${port}\nEditing:    ${file}`));
