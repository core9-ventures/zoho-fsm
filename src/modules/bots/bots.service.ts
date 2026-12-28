import "server-only";
import { BOT_ROWS, type BotKey, type BotView } from "./bots.types";
import type { BotContext, BotDef } from "./bots.kit";
import { fleetBot, installationsBot, serviceBot } from "./field.bots";
import { billingBot, invoicesBot } from "./money.bots";
import { ndBot } from "./nd.bot";
import { healthBot, safetyBot } from "./tower.bots";
import { visitsBot } from "./visit.bots";
import { dispatchBot, requestsBot } from "./work.bots";
import { ConflictError, ForbiddenError } from "@/lib/errors";

const BOTS: Record<BotKey, BotDef> = {
  health: healthBot,
  safety: safetyBot,
  dispatch: dispatchBot,
  requests: requestsBot,
  installations: installationsBot,
  service: serviceBot,
  visits: visitsBot,
  fleet: fleetBot,
  billing: billingBot,
  invoices: invoicesBot,
  nd: ndBot,
};

/** What a row is about. A bot can add its suggestion after a "|" (which technician, which hour): that part may change. */
const subject = (id: string) => id.split("|")[0];

export const botsService = {
  /** null: this person does not see the bot. */
  view: async (c: BotContext, bot: BotKey): Promise<BotView | null> => (BOTS[bot].see(c) ? BOTS[bot].read(c) : null),

  /** One button. The screen can be old, so the bot looks again and leaves out every row that no longer needs the work. */
  async run(c: BotContext, input: { bot: BotKey; task: string; act: string; ids: string[] }): Promise<string> {
    const bot = BOTS[input.bot];
    if (!bot.see(c)) throw new ForbiddenError();
    const task = (await bot.read(c))?.tasks.find((t) => t.key === input.task);
    const left = new Set(task?.rows.map((r) => subject(r.id)));
    const ids = [...new Map(input.ids.map((id) => [subject(id), id])).entries()].filter(([s]) => left.has(s)).map(([, id]) => id);
    if (!ids.length) throw new ConflictError("This is already done. Refresh the page.");
    if (!task?.acts?.some((a) => a.key === input.act)) throw new ForbiddenError("You cannot do this.");
    return bot.run(c, input.task, input.act, ids.slice(0, BOT_ROWS));
  },
};
