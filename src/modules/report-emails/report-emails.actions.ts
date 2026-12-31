"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { reportEmailSchema } from "./report-emails.rules";
import { reportEmailsService } from "./report-emails.service";
import { runAction } from "@/lib/action";

const PATH = "/settings/emails";
const roles = ["ADMIN", "SUPER_ADMIN"] as const;
const id = z.string().min(1).max(40);

export async function saveReportEmailAction(input: z.input<typeof reportEmailSchema>) {
  const res = await runAction({ roles, builtinOnly: true, input: reportEmailSchema }, input, ({ db, user, input }) => reportEmailsService.save(db, user, input));
  if (res.ok) revalidatePath(PATH);
  return res;
}

export async function removeReportEmailAction(input: string) {
  const res = await runAction({ roles, builtinOnly: true, input: id }, input, ({ db, user, input }) => reportEmailsService.remove(db, user, input));
  if (res.ok) revalidatePath(PATH);
  return res;
}

export async function sendReportToMeAction(input: string) {
  return runAction({ roles, builtinOnly: true, input: id }, input, ({ db, user, input }) => reportEmailsService.sendToMe(db, user, input));
}
