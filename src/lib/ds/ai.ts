import "server-only";
import { withSaved } from "@/lib/saved-settings";
import { logger } from "./logger";

/**
 * AI model chain (legacy server/lib/ai/index.js + providers/openai.js): any OpenAI-compatible /chat/completions
 * endpoint — Core9's own model on vLLM / Ollama / TGI / LiteLLM, or a hosted API — tried in order: main, then backups.
 * Keys and endpoints stay on the server. The main model can also be set on Settings, Connections.
 *
 *   LLM_BASE_URL  LLM_BASE_URL_2 (another way to the same service)  LLM_MODEL  LLM_MODEL_QUICK  LLM_API_KEY  LLM_AZURE=1
 *   LLM_FALLBACKS=[{"base":"…","model":"…","key":"…"}]   LLM_TOOLS=0 (no tool calling)   LLM_TIMEOUT_MS
 *   LLM_SYSTEM_PREFIX (house rules)   LLM_EXTRA_BODY (JSON merged into every request)
 */
type Model = { base: string; model: string; quick: string; key: string; azure: boolean };
/** A photo travels as a data URL in an OpenAI-style "image_url" part. */
export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null | ContentPart[];
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
};
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: object } };

/** Addresses that could not be reached, and until when they are tried last: a dead one would hold up every question. */
const away = new Map<string, number>();
const AWAY_MS = 5 * 60_000;

function chain(): { main: Model[]; models: Model[]; tools: boolean; timeoutMs: number; prefix: string; extra: object } {
  const E = withSaved(process.env);
  const main: Model = {
    base: (E.LLM_BASE_URL ?? "").replace(/\/$/, ""),
    model: E.LLM_MODEL ?? "",
    quick: E.LLM_MODEL_QUICK || E.LLM_MODEL || "",
    key: E.LLM_API_KEY ?? "",
    azure: E.LLM_AZURE === "1",
  };
  const second = (E.LLM_BASE_URL_2 ?? "").replace(/\/$/, "");
  const isAway = (m: Model) => Number((away.get(m.base) ?? 0) > Date.now());
  const mains = [main, ...(second ? [{ ...main, base: second }] : [])].filter((m) => m.base && m.model).sort((a, b) => isAway(a) - isAway(b));
  let backups: Model[] = [];
  try {
    backups = (JSON.parse(E.LLM_FALLBACKS || "[]") as Record<string, unknown>[])
      .filter((x) => x?.model)
      .map((x) => ({
        base: String(x.base ?? "").replace(/\/$/, ""),
        model: String(x.model),
        quick: String(x.quick ?? x.model),
        key: String(x.key ?? ""),
        azure: !!x.azure,
      }));
  } catch {
    logger.warn("LLM_FALLBACKS is not valid JSON; backup models are off.");
  }
  let extra = {};
  try {
    extra = E.LLM_EXTRA_BODY ? JSON.parse(E.LLM_EXTRA_BODY) : {};
  } catch {
    logger.warn("LLM_EXTRA_BODY is not valid JSON; ignored.");
  }
  return {
    main: mains,
    models: [...mains, ...backups.filter((m) => m.base)],
    tools: E.LLM_TOOLS !== "0",
    timeoutMs: Number(E.LLM_TIMEOUT_MS || 90_000),
    prefix: E.LLM_SYSTEM_PREFIX ?? "",
    extra,
  };
}

export const aiLimits = () => {
  const c = chain();
  return {
    configured: c.models.length > 0,
    tools: c.tools && c.models.length > 0,
    /** Photo reading (LLM_VISION=0 turns it off for a model that cannot see images). */
    images: c.models.length > 0 && process.env.LLM_VISION !== "0",
    backups: c.models.length - c.main.length,
  };
};

/** One short question to this model, to see that the address, the name and the key are right. */
export async function testModel(m: { base: string; model: string; key: string; azure?: boolean }): Promise<void> {
  const r = await fetch(`${m.base.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(m.key && (m.azure ? { "api-key": m.key } : { Authorization: `Bearer ${m.key}` })) },
    body: JSON.stringify({ model: m.model, messages: [{ role: "user", content: "Answer with the word OK." }] }),
    signal: AbortSignal.timeout(45_000),
  });
  const j = (await r.json().catch(() => null)) as { choices?: unknown[] } | null;
  if (r.status === 401 || r.status === 403) throw new Error(m.key ? "The service refused the API key." : "The service needs an API key, and none is saved.");
  if (r.status === 404) throw new Error("Nothing found there. Check the address and the model name.");
  if (!r.ok || !j?.choices?.length) throw new Error(`The service did not give an answer (${r.status}).`);
}

/** The main model is set and can see pictures. */
export const mainModelReady = () => chain().main.length > 0 && process.env.LLM_VISION !== "0";

export class AiNotConfigured extends Error {}

/** One chat completion, trying each model in turn. Returns the assistant message (with tool_calls if any). */
export async function chat(
  messages: ChatMessage[],
  tools?: ToolSpec[],
  tier: "main" | "quick" = "main",
  /** mainOnly: what is sent may not go to a backup model. */
  opts: { mainOnly?: boolean } = {},
): Promise<ChatMessage> {
  const c = chain();
  const models = opts.mainOnly ? c.main : c.models;
  if (!models.length)
    throw new AiNotConfigured("No AI model is connected yet (Settings, Connections).");
  const msgs = [...(c.prefix ? [{ role: "system" as const, content: c.prefix }] : []), ...messages.slice(-40)];
  let last: unknown;
  for (const m of models) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), c.timeoutMs);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (m.key) {
        if (m.azure) headers["api-key"] = m.key;
        else headers.Authorization = `Bearer ${m.key}`;
      }
      const body = {
        model: tier === "quick" ? m.quick : m.model,
        messages: msgs,
        temperature: 0.2,
        ...(c.tools && tools?.length ? { tools } : {}),
        ...c.extra,
      };
      const r = await fetch(`${m.base}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: ctl.signal,
      }).catch((err) => {
        away.set(m.base, Date.now() + AWAY_MS);
        throw err;
      });
      away.delete(m.base);
      const j = (await r.json().catch(() => ({}))) as {
        choices?: { message?: ChatMessage }[];
        error?: { message?: string };
      };
      if (!r.ok) throw new Error(j.error?.message ?? `AI service error ${r.status}`);
      return j.choices?.[0]?.message ?? { role: "assistant", content: "" };
    } catch (err) {
      last = err;
      logger.warn({ model: m.model, err: String(err) }, "ai.model_failed");
    } finally {
      clearTimeout(t);
    }
  }
  throw last instanceof Error ? last : new Error("The AI service failed.");
}
