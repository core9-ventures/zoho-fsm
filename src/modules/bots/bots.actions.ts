"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { botsService } from "./bots.service";
import { BOT_KEYS, BOT_ROWS } from "./bots.types";
import { runAction } from "@/lib/action";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { PERMISSIONS } from "@/lib/permissions";

const schema = z.object({
  bot: z.enum(BOT_KEYS),
  task: z.string().min(1).max(20),
  act: z.string().min(1).max(20),
  ids: z.array(z.string().min(1).max(200)).min(1).max(BOT_ROWS),
});

/** One button of a bot. Each bot checks the rights itself, as its screen does. */
export async function runBotAction(input: z.input<typeof schema>) {
  const res = await runAction({ roles: ["ADMIN", "DISPATCHER"], permission: PERMISSIONS, input: schema }, input, async ({ db, user, input }) =>
    botsService.run({ db, user, ds: await getDsUser().catch(() => null) }, input),
  );
  if (res.ok) revalidatePath("/", "layout");
  return res;
}
