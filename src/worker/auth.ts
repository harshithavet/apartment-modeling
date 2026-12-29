const COOKIE = "plan_session";
const SESSION_SECONDS = 30 * 24 * 3600;
export const MIN_PASSWORD = 12;

const bytes = (s: string) => new TextEncoder().encode(s);
const hmacKey = (password: string) =>
  crypto.subtle.importKey("raw", bytes(`floor-plan-v1:${password}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** Constant-time check of a password guess. */
export async function passwordMatches(guess: string, password: string): Promise<boolean> {
  const proof = await crypto.subtle.sign("HMAC", await hmacKey(guess), bytes("login"));
  return crypto.subtle.verify("HMAC", await hmacKey(password), proof, bytes("login"));
}

// The password signs the sessions, so changing it signs everybody out.
export async function sessionCookie(password: string, secure: boolean): Promise<string> {
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(password), bytes(`session:${expires}`)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${COOKIE}=${expires}.${hex}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export async function signedIn(req: Request, password: string): Promise<boolean> {
  const m = new RegExp(`(?:^|; )${COOKIE}=(\\d{1,12})\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.get("cookie") ?? "");
  if (!m || Number(m[1]) <= Date.now() / 1000) return false;
  const sig = Uint8Array.from(m[2].match(/../g)!, (h) => parseInt(h, 16));
  return crypto.subtle.verify("HMAC", await hmacKey(password), sig, bytes(`session:${m[1]}`));
}

const shell = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="icon" href="data:,"><style>
body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#eaf4fb;color:#1c2b4a;font:16px/1.4 system-ui,sans-serif}
.card{display:grid;gap:14px;width:min(320px,88vw);padding:24px;background:#fff;border-radius:10px}
h1{margin:0;font-size:20px}label{display:grid;gap:4px}p{margin:0}[role=alert]{color:#cf2436}
input,button{font:inherit;padding:10px;border-radius:6px;border:1px solid #aebbd0}
button{background:#3a4fc4;border-color:#3a4fc4;color:#fff;font-weight:600;cursor:pointer}
:focus-visible{outline:3px solid #f0a830;outline-offset:1px}
</style></head><body>${body}</body></html>`;

export const loginPage = (error = "") => shell("Sign in", `<form class="card" method="post" action="/login"><h1>Floor plan</h1>
<label>Password <input name="password" type="password" autocomplete="current-password" required autofocus></label>
${error ? `<p role="alert">${error}</p>` : ""}<button>Open</button></form>`);

export const setupPage = shell("Setup needed", `<div class="card"><h1>Almost ready</h1>
<p>Set a secret named <b>APP_PASSWORD</b> with at least ${MIN_PASSWORD} characters in this Worker's settings, then reload this page.</p></div>`);
