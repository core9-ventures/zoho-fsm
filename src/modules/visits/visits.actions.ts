"use server";

import { revalidatePath } from "next/cache";
import { assignVisitSchema, cancelVisitSchema, logVisitSchema, type AssignVisitInput, type CancelVisitInput, type LogVisitInput } from "./visits.schema";
import { visitsService, type VisitContext } from "./visits.service";
import { runAction } from "@/lib/action";
import { requireUser as requireDsUser } from "@/lib/ds/auth";

const OPS = ["ADMIN", "DISPATCHER"] as const;
const context = async ({ db, user }: Pick<VisitContext, "db" | "user">): Promise<VisitContext> => ({ db, user, ds: await requireDsUser() });
const done = <T extends { ok: boolean }>(res: T) => {
  if (res.ok) revalidatePath("/", "layout");
  return res;
};

export async function logVisitAction(input: LogVisitInput) {
  return done(await runAction({ roles: OPS, permission: "dispatch:view", input: logVisitSchema }, input, async (x) => visitsService.log(await context(x), x.input)));
}

export async function assignVisitAction(input: AssignVisitInput) {
  return done(await runAction({ roles: OPS, permission: "dispatch:edit", input: assignVisitSchema }, input, async (x) => visitsService.assign(await context(x), x.input)));
}

export async function cancelVisitAction(input: CancelVisitInput) {
  return done(await runAction({ roles: OPS, permission: "dispatch:edit", input: cancelVisitSchema }, input, async (x) => visitsService.cancel(await context(x), x.input)));
}
