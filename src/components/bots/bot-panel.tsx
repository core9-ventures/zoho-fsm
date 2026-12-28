import { Suspense } from "react";
import { BotCard } from "./bot-card";
import { dbFor, requireUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { logger } from "@/lib/logger";
import { BOT_NAMES, BOT_ROWS, botsService, type BotKey } from "@/modules/bots";

/** The bot of a screen. It loads after the page, and a bot that fails never takes the page down. */
export function BotPanel({ bot }: { bot: BotKey }) {
  return (
    <Suspense fallback={<p className="bg-card text-muted-foreground rounded-lg border p-3 text-sm">{BOT_NAMES[bot]} is looking…</p>}>
      <Panel bot={bot} />
    </Suspense>
  );
}

async function Panel({ bot }: { bot: BotKey }) {
  const user = await requireUser();
  if (!user.companyId) return null;
  const view = await botsService.view({ db: dbFor(user), user, ds: await getDsUser().catch(() => null) }, bot).catch((err) => {
    logger.error({ err, bot }, "bot.view_failed");
    return { line: "The bot could not look just now. Refresh the page to try again.", tasks: [], waiting: true };
  });
  if (!view) return null;
  const tasks = view.tasks.map((t) => ({ ...t, total: t.rows.length, rows: t.rows.slice(0, BOT_ROWS) }));
  return <BotCard bot={bot} line={view.line} waiting={view.waiting} tasks={tasks} />;
}
