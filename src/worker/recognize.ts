import { PARTS, question, type Kind } from "../core/style.ts";

/** Both read pictures and are included in Cloudflare's free daily allowance. The second is only tried if the first is unavailable. */
const MODELS = ["@cf/google/gemma-4-26b-a4b-it", "@cf/meta/llama-4-scout-17b-16e-instruct"];

/** The part of Cloudflare's AI binding used here, so tests can stand in for it. */
export type Reader = { run(model: string, input: Record<string, unknown>): Promise<unknown> };
export type Recognized = { ok: true; answer: string } | { ok: false; status: number; error: string };

/** The two models wrap their answers differently. */
function textOf(out: unknown): string {
  const o = (out ?? {}) as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  const said = o.choices?.[0]?.message?.content ?? o.response;
  return typeof said === "string" ? said : said ? JSON.stringify(said) : "";
}

/** Asks which parts a product in a photo is built from. Only the photo and the product's name are sent. */
export async function recognize(input: unknown, reader: Reader | undefined): Promise<Recognized> {
  const { kind, name, photo } = (input ?? {}) as Record<string, unknown>;
  if (typeof kind !== "string" || !Object.hasOwn(PARTS, kind) || typeof name !== "string") return { ok: false, status: 400, error: "That can't be read." };
  if (typeof photo !== "string" || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)) return { ok: false, status: 400, error: "That isn't a photo." };
  if (!reader) return { ok: false, status: 503, error: "Reading photos isn't set up." };
  const messages = [{ role: "user", content: [{ type: "text", text: question(kind as Kind, name) }, { type: "image_url", image_url: { url: photo } }] }];
  for (const model of MODELS) {
    try {
      const gemma = model.includes("gemma");
      const out = await reader.run(model, {
        messages, temperature: 0,
        // Thinking first would use several times as much of the daily allowance.
        ...(gemma ? { max_completion_tokens: 400, chat_template_kwargs: { enable_thinking: false } } : { max_tokens: 400 }),
      });
      const answer = textOf(out);
      if (answer.includes("{")) return { ok: true, answer: answer.slice(0, 4000) };
    } catch (e) {
      const problem = String((e as Error).message ?? e);
      if (/3036|daily free allocation/i.test(problem)) return { ok: false, status: 429, error: "Today's free photo readings are used up." };
      console.warn(`${model}: ${problem.slice(0, 200)}`);
    }
  }
  return { ok: false, status: 502, error: "The photo reader didn't answer." };
}
