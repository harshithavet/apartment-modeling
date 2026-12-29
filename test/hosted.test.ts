import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const port = 5210;
const url = `http://127.0.0.1:${port}`;
const password = "correct horse battery";
let server: ChildProcess;
let dir: string;

const start = (env: Record<string, string>) =>
  spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], {
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), APP_PASSWORD: "", ...env }, stdio: "ignore",
  });
const login = (guess: string) =>
  fetch(`${url}/login`, { method: "POST", body: new URLSearchParams({ password: guess }), redirect: "manual" });
const sofa = { op: "add", item: { type: "sofa", label: "Sofa", width: 84, depth: 36, x: 0, y: 0 } };
const post = (cookie = "") =>
  fetch(`${url}/api/op`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(sofa) });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "plan-"));
  server = start({ APP_PASSWORD: password, APARTMENT_FILE: join(dir, "apartment.json") });
  for (let i = 0; i < 80; i++) {
    if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
}, 15_000);
afterAll(() => { server.kill(); });

it("refuses to start without a strong password", async () => {
  const [code] = await once(start({ APP_PASSWORD: "short", APARTMENT_FILE: join(dir, "other.json") }), "exit");
  expect(code).toBe(1);
});

it("shows nothing before sign-in", async () => {
  expect(await (await fetch(url)).text()).toContain('action="/login"');
  for (const p of ["/api/events", "/api/download", "/api/session", "/index.html", "/apartment.json"]) {
    expect((await fetch(url + p)).status, p).toBe(401);
  }
  expect((await post()).status).toBe(401);
  expect((await post(`plan_session=9999999999.${"0".repeat(64)}`)).status).toBe(401);
});

it("signs in, saves, backs up and downloads", async () => {
  expect((await login("wrong password")).status).toBe(401);
  const res = await login(password);
  expect(res.status).toBe(303);
  const header = res.headers.get("set-cookie")!;
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(header).toContain(flag);
  const cookie = header.split(";")[0];
  expect((await post(cookie)).status).toBe(200);
  const saved = await (await fetch(`${url}/api/download`, { headers: { cookie } })).json();
  expect(saved.furniture).toHaveLength(1);
  expect((await readdir(join(dir, "backups"))).filter((f) => f.endsWith(".json"))).toHaveLength(1);

  // A raw request, because fetch would tidy the path.
  const status = await new Promise((done) =>
    request({ port, host: "127.0.0.1", path: "/../package.json", headers: { cookie } }, (r) => { r.resume(); done(r.statusCode); }).end());
  expect(status).toBe(404);
});

it("blocks repeated wrong passwords", async () => {
  let status = 0;
  for (let i = 0; i < 35 && status !== 429; i++) status = (await login(`guess ${i}`)).status;
  expect(status).toBe(429);
}, 20_000);
