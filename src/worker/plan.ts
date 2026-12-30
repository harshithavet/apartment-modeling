import { DurableObject } from "cloudflare:workers";
import { MANY_DESIGNS, MANY_MODELS, unusedDesigns } from "../core/design.ts";
import { MAX_MODEL } from "../core/model.ts";
import { apply, blankLayout, ConflictError, mergeLibrary, parse } from "../core/operations.ts";
import { Layout, type Item } from "../core/schema.ts";
import { passwordMatches } from "./auth.ts";

export interface Env {
  APP_PASSWORD?: string;
  AI?: Ai;
  ASSETS: Fetcher;
  PLAN: DurableObjectNamespace<FloorPlan>;
}

export type Saved = { ok: true; layout: Layout; id?: string; item?: Item } | { ok: false; status: 400 | 409; error: string };

const KEEP_BACKUPS = 30;
const KEEP_IMAGES = 5;
// One stored value can hold 2 MB, so models are kept in slices.
const SLICE = 1_800_000;
const SLICES = Math.ceil(MAX_MODEL / SLICE);
const FAILURE_WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 30;

/** Holds the one shared layout. Cloudflare runs a single copy, so edits are handled one at a time. */
export class FloorPlan extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered without waking this object, which keeps idle pages free.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async layout(): Promise<Layout> {
    return (await this.ctx.storage.get<Layout>("layout")) ?? blankLayout();
  }

  async edit(op: unknown): Promise<Saved> {
    return this.ctx.blockConcurrencyWhile(async () => {
      try {
        const { layout, id, item } = apply(await this.layout(), op);
        await this.save(layout);
        return { ok: true as const, layout, id, item };
      } catch (e) {
        return { ok: false as const, status: e instanceof ConflictError ? 409 : 400, error: (e as Error).message };
      }
    });
  }

  /** Swaps in a whole layout, keeping the old one as the "before-restore" copy. */
  async replace(input: unknown): Promise<Saved> {
    return this.ctx.blockConcurrencyWhile(async () => {
      try {
        const current = await this.layout();
        const next = parse(Layout, input);
        const layout = { ...next, revision: current.revision + 1, library: mergeLibrary(current.library, next.library) };
        await this.ctx.storage.put("before-restore", current);
        await this.save(layout);
        return { ok: true as const, layout };
      } catch (e) {
        return { ok: false as const, status: 400, error: (e as Error).message };
      }
    });
  }

  private async save(layout: Layout) {
    const today = `backup:${new Date().toISOString().slice(0, 10)}`;
    const newDay = (await this.ctx.storage.get(today)) === undefined;
    await this.ctx.storage.put({ layout, [today]: layout });
    if (newDay) {
      const days = [...(await this.ctx.storage.list({ prefix: "backup:" })).keys()];
      await this.ctx.storage.delete(days.slice(0, -KEEP_BACKUPS));
    }
    const message = JSON.stringify(layout);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(message); } catch { /* already closing */ }
    }
  }

  /** Keeps a few older pictures too, so undo and saved copies still find theirs. */
  async addImage(bytes: Uint8Array): Promise<string> {
    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    await this.ctx.storage.put(`image:${id}`, bytes);
    const ids = [...(await this.ctx.storage.list({ prefix: "image:" })).keys()];
    await this.ctx.storage.delete(ids.slice(0, -KEEP_IMAGES));
    return id;
  }

  async image(id: string): Promise<Uint8Array | null> {
    return (await this.ctx.storage.get<Uint8Array>(`image:${id}`)) ?? null;
  }

  /** Pictures of real products. One stays as long as the plan, My furniture or a saved copy uses it. */
  async addDesign(bytes: Uint8Array): Promise<string> {
    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    await this.ctx.storage.put(`design:${id}`, bytes);
    await this.tidy("designs", MANY_DESIGNS, id, (old) => [`design:${old}`]);
    return id;
  }

  /** 3D models of real products, kept as long as anything uses them. */
  async addModel(bytes: Uint8Array): Promise<string> {
    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const slices = Array.from({ length: Math.ceil(bytes.length / SLICE) }, (_, n) => [`model:${id}:${n}`, bytes.slice(n * SLICE, (n + 1) * SLICE)]);
    await this.ctx.storage.put(Object.fromEntries(slices));
    await this.tidy("models", MANY_MODELS, id, (old) => Array.from({ length: SLICES }, (_, n) => `model:${old}:${n}`));
    return id;
  }

  async model(id: string): Promise<Uint8Array | null> {
    if (!/^[\w-]+$/.test(id)) return null;
    const slices = [...(await this.ctx.storage.list<Uint8Array>({ prefix: `model:${id}:` })).values()];
    if (!slices.length) return null;
    const all = new Uint8Array(slices.reduce((n, s) => n + s.length, 0));
    let at = 0;
    for (const s of slices) { all.set(s, at); at += s.length; }
    return all;
  }

  /** Once there are many files of a sort, removes those that nothing uses any more. */
  private async tidy(list: string, many: number, added: string, keys: (id: string) => string[]) {
    // Names are kept apart from the files, so this never reads every file.
    const names = (await this.ctx.storage.get<string[]>(list)) ?? [];
    let kept = [...names, added];
    if (kept.length > many) {
      const copies = await this.ctx.storage.list({ prefix: "backup:" });
      const text = JSON.stringify([await this.layout(), await this.ctx.storage.get("before-restore"), ...copies.values()]);
      const old = unusedDesigns(kept, text, Date.now()).slice(0, Math.floor(128 / keys("").length)); // storage deletes at most 128 at once
      if (old.length) await this.ctx.storage.delete(old.flatMap(keys));
      kept = kept.filter((id) => !old.includes(id));
    }
    await this.ctx.storage.put(list, kept);
  }

  async design(id: string): Promise<Uint8Array | null> {
    return (await this.ctx.storage.get<Uint8Array>(`design:${id}`)) ?? null;
  }

  /** Newest first. Each is the last version of a day on which something changed. */
  async backups(): Promise<string[]> {
    const days = [...(await this.ctx.storage.list({ prefix: "backup:" })).keys()].map((k) => k.slice(7)).reverse();
    return (await this.ctx.storage.get("before-restore")) === undefined ? days : ["before-restore", ...days];
  }

  async backup(name: string): Promise<Layout | null> {
    return (await this.ctx.storage.get<Layout>(name === "before-restore" ? name : `backup:${name}`)) ?? null;
  }

  /** Wrong guesses are limited for everyone together, so changing address doesn't help. */
  async login(guess: string): Promise<"ok" | "wrong" | "blocked"> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const failures = ((await this.ctx.storage.get<number[]>("failures")) ?? []).filter((t) => Date.now() - t < FAILURE_WINDOW_MS);
      if (failures.length >= MAX_FAILURES) return "blocked" as const;
      if (await passwordMatches(guess, this.env.APP_PASSWORD ?? "")) return "ok" as const;
      await this.ctx.storage.put("failures", [...failures, Date.now()]);
      return "wrong" as const;
    });
  }

  /** Live updates. The current layout goes out first, then every later one. */
  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify(await this.layout()));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketClose(ws: WebSocket) {
    ws.close();
  }
}
