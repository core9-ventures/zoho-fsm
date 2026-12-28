import "server-only";
import type { BotView } from "./bots.types";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import type { CurrentUser as DsUser } from "@/lib/ds/auth";
import { AppError, BadRequestError, ConflictError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { hasPermission, type AppPermission } from "@/lib/permissions";
import { workOrdersService } from "@/modules/work-orders";

/** Who asks, and the client picked at the top (null for someone without the DriveSense part). */
export type BotContext = { db: AppDb; user: CurrentUser; ds: DsUser | null };

export type BotDef = {
  /** May see the bot. */
  see(c: BotContext): boolean;
  /** null: nothing to say to this person. */
  read(c: BotContext): Promise<BotView | null>;
  /** Does one button for `ids`, all of them rows that still need it. Returns what was done, in words. */
  run(c: BotContext, task: string, act: string, ids: string[]): Promise<string>;
};

/** The office (Admin or Dispatcher), and with a custom role only with that permission. */
export const may = ({ user }: Pick<BotContext, "user">, permission: AppPermission) =>
  !!user.companyId && ["ADMIN", "DISPATCHER"].includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, permission));

export const daysSince = (at: Date | string) => Math.floor((Date.now() - new Date(at).getTime()) / 86_400_000);

/** Does the work one by one, so one that fails does not stop the others, and says which failed and why. */
export async function each<T>(list: T[], name: (t: T) => string, said: (done: number) => string, work: (t: T) => Promise<unknown>) {
  let done = 0;
  const failed: string[] = [];
  for (const t of list) {
    try {
      await work(t);
      done++;
    } catch (err) {
      if (!(err instanceof AppError)) logger.error({ err }, "bot.step_failed");
      failed.push(`${name(t)}: ${err instanceof AppError ? err.message : "failed"}`);
    }
  }
  const notDone = failed.length ? `${failed.length} not done. ${failed.slice(0, 3).join(" ")}` : "";
  if (!done) throw new ConflictError(notDone || "There is nothing left to do here.");
  return [said(done), notDone].filter(Boolean).join(". ");
}

export type NewJob = {
  customerId: string;
  plate: string;
  /** Before the plate in the title: "Redo", "Installation". The title is how a planned vehicle is recognised. */
  what: string;
  lines: (string | false | null | undefined)[];
  priority: "HIGH" | "MEDIUM" | "LOW";
};

/** A new work order without a technician: it waits on the Dispatch board, where the Dispatch bot suggests one. */
export const makeJob = (c: BotContext, j: NewJob) =>
  workOrdersService.create(c.db, c.user, {
    customerId: j.customerId,
    addressId: "",
    assetId: "",
    title: `${j.what} ${j.plate}`,
    description: j.lines.filter(Boolean).join("\n"),
    priority: j.priority,
    dueDate: "",
    checklistTemplateId: "",
  });

export const unknownButton = () => new BadRequestError("This button is not known.");
