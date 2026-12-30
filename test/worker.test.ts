// Runs the real Worker in Cloudflare's local runtime.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { blankLayout } from "../src/core/operations.ts";

const password = "correct horse battery";
const running: ChildProcess[] = [];
let cookie = "";

async function start(port: number, secret: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "plan-"));
  const child = spawn("node_modules/.bin/wrangler",
    ["dev", "--local", "--port", String(port), "--inspector-port", String(port + 100), "--persist-to", dir, "--var", `APP_PASSWORD:${secret}`],
    { env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: "ignore", detached: true });
  running.push(child);
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 200; i++) {
    if (await fetch(url).then(() => true, () => false)) return url;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("wrangler dev did not start");
}

let url = "";
beforeAll(async () => { url = await start(5310, password); }, 40_000);
afterAll(() => { for (const c of running) process.kill(-c.pid!); });

const login = (guess: string) => fetch(`${url}/login`, { method: "POST", body: new URLSearchParams({ password: guess }), redirect: "manual" });
const get = (path: string) => fetch(url + path, { headers: { cookie } });
const post = (path: string, body: unknown, as = cookie) =>
  fetch(url + path, { method: "POST", headers: { "content-type": "application/json", cookie: as }, body: JSON.stringify(body) });
const add = { op: "add", item: { type: "sofa", label: "Sofa", width: 84, depth: 36, x: 0, y: 0 } };

it("stays locked while the password is missing or too short", async () => {
  const locked = await start(5311, "change-me");
  for (const p of ["/", "/api/download", "/login"]) expect((await fetch(locked + p)).status, p).toBe(503);
}, 40_000);

it("shows nothing before sign-in", async () => {
  expect(await (await fetch(url)).text()).toContain('action="/login"');
  for (const p of ["/api/live", "/api/download", "/api/backups", "/api/session", "/index.html", "/assets/x.js"]) {
    expect((await fetch(url + p)).status, p).toBe(401);
  }
  expect((await post("/api/op", add)).status).toBe(401);
  expect((await post("/api/op", add, `plan_session=9999999999.${"0".repeat(64)}`)).status).toBe(401);
});

it("signs in", async () => {
  expect((await login("wrong password")).status).toBe(401);
  const res = await login(password);
  expect(res.status).toBe(303);
  const header = res.headers.get("set-cookie")!;
  for (const flag of ["HttpOnly", "SameSite=Lax"]) expect(header).toContain(flag);
  cookie = header.split(";")[0];
  expect(await (await get("/")).text()).toContain('id="plan"');
});

it("loses no edits when two people save at once, and tells both", async () => {
  const seen: number[] = [];
  // Node accepts headers here, unlike browsers.
  const ws = new WebSocket(`${url.replace("http", "ws")}/api/live`, { headers: { cookie } } as unknown as string[]);
  ws.onmessage = (e) => seen.push(JSON.parse(e.data).revision);
  await new Promise((r) => (ws.onopen = r));
  const person = async () => { for (let i = 0; i < 15; i++) expect((await post("/api/op", add)).status).toBe(200); };
  await Promise.all([person(), person()]);
  const saved = await (await get("/api/download")).json();
  expect(saved.furniture).toHaveLength(30);
  expect(new Set(saved.furniture.map((f: { id: string }) => f.id)).size).toBe(30);
  await expect.poll(() => seen.at(-1)).toBe(30);
  expect(seen).toEqual(Array.from({ length: 31 }, (_, i) => i));
  ws.close();
});

it("reports conflicts and bad input", async () => {
  expect((await post("/api/op", { op: "move", id: "sofa-1", x: 5, expected: { x: 99 } })).status).toBe(409);
  expect((await post("/api/op", { op: "update", id: "sofa-1", changes: { width: -1 } })).status).toBe(400);
  expect((await post("/api/op", { junk: "x".repeat(120_000) })).status).toBe(413);
  expect((await fetch(`${url}/api/op`, { method: "POST", headers: { cookie, "content-type": "text/plain" }, body: JSON.stringify(add) })).status).toBe(415);
  expect((await post("/api/product", { url: "https://127.0.0.1/" })).status).toBe(400);
  expect((await post("/api/product", { url: "https://example.com/" }, "")).status).toBe(401);
  expect((await get("/api/download?backup=layout")).status).toBe(404);
});

it("stores plan pictures, and only pictures", async () => {
  const send = (body: Uint8Array<ArrayBuffer>, type = "image/jpeg", as = cookie) =>
    fetch(`${url}/api/plan-image`, { method: "POST", headers: { cookie: as, "content-type": type }, body });
  const jpeg = new Uint8Array(1_500_000).fill(7);
  jpeg.set([0xff, 0xd8]);
  expect((await send(jpeg, "image/jpeg", "")).status).toBe(401);
  expect((await send(jpeg, "text/html")).status).toBe(415);
  expect((await send(new Uint8Array(10))).status).toBe(400);
  expect((await send(new Uint8Array(2_000_000))).status).toBe(413);
  const { id } = await (await send(jpeg)).json();
  const back = await get(`/api/plan-image?id=${id}`);
  expect(back.headers.get("content-type")).toBe("image/jpeg");
  expect(new Uint8Array(await back.arrayBuffer())).toEqual(jpeg);
  expect((await fetch(`${url}/api/plan-image?id=${id}`)).status).toBe(401);
  expect((await get("/api/plan-image?id=nope")).status).toBe(404);
});

it("stores designs for signed-in people only", async () => {
  const send = (body: Uint8Array<ArrayBuffer>, as = cookie) => fetch(`${url}/api/design`, { method: "POST", headers: { cookie: as, "content-type": "image/jpeg" }, body });
  const jpeg = new Uint8Array(300_000).fill(9);
  jpeg.set([0xff, 0xd8]);
  expect((await send(jpeg, "")).status).toBe(401);
  expect((await send(new Uint8Array(10))).status).toBe(400);
  expect((await send(new Uint8Array(700_000))).status).toBe(413);
  const { id } = await (await send(jpeg)).json();
  expect(new Uint8Array(await (await get(`/api/design?id=${id}`)).arrayBuffer())).toEqual(jpeg);
  expect((await get("/api/plan-image?id=" + id)).status).toBe(404);
  expect((await fetch(`${url}/api/design?id=${id}`)).status).toBe(401);
  expect((await post("/api/product-photo", { url: "http://127.0.0.1/a.jpg" })).status).toBe(400);
  expect((await post("/api/recognize", { kind: "seat", name: "Chair", photo: "x" })).status).toBe(400);
  expect((await post("/api/recognize", {}, "")).status).toBe(401);
  expect((await post("/api/product-photo", { url: "https://example.com/a.jpg" }, "")).status).toBe(401);
});

it("restores a file and keeps the layout it replaced", async () => {
  expect((await post("/api/restore", { nonsense: true })).status).toBe(400);
  const res = await post("/api/restore", { ...blankLayout(), name: "Restored" });
  expect((await res.json()).layout).toMatchObject({ name: "Restored", revision: 31, furniture: [] });
  const names: string[] = await (await get("/api/backups")).json();
  expect(names).toHaveLength(2);
  expect((await (await get(`/api/download?backup=${names[0]}`)).json()).furniture).toHaveLength(30);
});

it("blocks repeated wrong passwords", async () => {
  let status = 0;
  for (let i = 0; i < 35 && status !== 429; i++) status = (await login(`guess ${i}`)).status;
  expect(status).toBe(429);
  expect((await login(password)).status).toBe(429);
  expect((await get("/api/session")).status).toBe(200);
});

it("stores 3D models in slices, for signed-in people only", async () => {
  const send = (body: Uint8Array<ArrayBuffer>, as = cookie, type = "model/gltf-binary") => fetch(`${url}/api/model`, { method: "POST", headers: { cookie: as, "content-type": type }, body });
  const glb = new Uint8Array(4_500_001).map((_, n) => (n * 7) % 251);
  glb.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
  const { id } = await (await send(glb)).json() as { id: string };
  expect(Buffer.from(await (await get(`/api/model?id=${id}`)).arrayBuffer()).equals(Buffer.from(glb))).toBe(true);
  expect((await send(glb, "")).status).toBe(401);
  expect((await fetch(`${url}/api/model?id=${id}`)).status).toBe(401);
  expect((await send(new Uint8Array(100))).status).toBe(400);
  expect((await send(glb, cookie, "text/html")).status).toBe(415);
  const huge = new Uint8Array(15_000_001);
  huge.set(glb.subarray(0, 8));
  expect((await send(huge)).status).toBe(413);
  for (const bad of ["nope", "", id.slice(0, 5)]) expect((await get(`/api/model?id=${bad}`)).status).toBe(404);
  expect((await post("/api/product-model", { url: "http://127.0.0.1/a.glb" })).status).toBe(400);
});
