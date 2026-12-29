import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

const COOKIE = "plan_session";
const SESSION_SECONDS = 30 * 24 * 3600;
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 30;

/** One shared password. Changing it signs everybody out, because it also signs the sessions. */
export function createAuth(password: string) {
  const derive = (p: string) => scryptSync(p, "floor-plan-session-v1", 32);
  const key = derive(password);
  const sign = (value: string) => createHmac("sha256", key).update(value).digest();
  let failures: number[] = [];

  return {
    /** Wrong guesses are limited for everyone together, since client addresses can be faked behind a proxy. */
    blocked(): boolean {
      failures = failures.filter((t) => Date.now() - t < WINDOW_MS);
      return failures.length >= MAX_FAILURES;
    },
    check(guess: string): boolean {
      const ok = timingSafeEqual(derive(guess), key);
      if (!ok) failures.push(Date.now());
      return ok;
    },
    cookie(): string {
      const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
      return `${COOKIE}=${expires}.${sign(expires).toString("hex")}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
    },
    signedIn(req: IncomingMessage): boolean {
      const m = new RegExp(`(?:^|; )${COOKIE}=(\\d{1,12})\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie ?? "");
      return !!m && Number(m[1]) > Date.now() / 1000 && timingSafeEqual(Buffer.from(m[2], "hex"), sign(m[1]));
    },
  };
}

export const loginPage = (error = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in</title><link rel="icon" href="data:,"><style>
body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#eaf4fb;color:#1c2b4a;font:16px/1.4 system-ui,sans-serif}
form{display:grid;gap:14px;width:min(320px,88vw);padding:24px;background:#fff;border-radius:10px}
h1{margin:0;font-size:20px}label{display:grid;gap:4px}p{margin:0;color:#cf2436}
input,button{font:inherit;padding:10px;border-radius:6px;border:1px solid #aebbd0}
button{background:#3a4fc4;border-color:#3a4fc4;color:#fff;font-weight:600;cursor:pointer}
:focus-visible{outline:3px solid #f0a830;outline-offset:1px}
</style></head><body><form method="post" action="/login"><h1>Floor plan</h1>
<label>Password <input name="password" type="password" autocomplete="current-password" required autofocus></label>
${error ? `<p role="alert">${error}</p>` : ""}<button>Open</button></form></body></html>`;
