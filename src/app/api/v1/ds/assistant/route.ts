import { z } from "zod";
import { AiNotConfigured, aiLimits } from "@/lib/ds/ai";
import { route } from "@/lib/ds/api";
import { AppError } from "@/lib/ds/errors";
import { ask, chatDrafts, draftsReply } from "@/modules/ds/copilot";
import { loadFleet } from "@/modules/ds/fleet";

const body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
    .min(1)
    .max(40),
});

/**
 * POST /api/v1/assistant — one chat turn. A work report ("JW-2619 redo done, device 67…") becomes draft records to
 * verify (no AI model needed); anything else is a question the assistant answers. 60 per minute per IP.
 */
export const POST = route({ body, rateLimitPerMinute: 60 }, async ({ db, user, body }) => {
  const last = body.messages.at(-1);
  if (last?.role === "user") {
    const jobs = await chatDrafts(db, user, await loadFleet(user), last.content);
    if (jobs) return { reply: draftsReply(jobs), jobs };
  }
  try {
    return { reply: await ask(user, body.messages), jobs: [] };
  } catch (err) {
    if (err instanceof AiNotConfigured) throw new AppError(err.message, 503, "AI_NOT_CONFIGURED");
    throw new AppError("The assistant could not answer right now. Try again in a moment.", 502, "AI_FAILED");
  }
});

/** GET /api/v1/assistant — whether a model is configured and can read photos. */
export const GET = route({}, async () => aiLimits());
