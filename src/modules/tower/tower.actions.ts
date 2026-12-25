"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/action";
import { moveCaseSchema, openCaseSchema, outSchema, reviewSchema } from "./tower.rules";
import { towerService } from "./tower.service";

const EDIT = { roles: ["ADMIN", "DISPATCHER"], permission: "tower:edit" } as const;
const refresh = <T extends { ok: boolean }>(res: T) => {
  if (res.ok) revalidatePath("/tower", "layout");
  return res;
};

/** A person says whether a driving alert is right. */
export async function reviewAlertAction(input: unknown) {
  return refresh(await runAction({ ...EDIT, input: reviewSchema }, input, ({ db, user, input }) => towerService.review(db, user, input)));
}
export async function takeOutOfUseAction(input: unknown) {
  return refresh(await runAction({ ...EDIT, input: outSchema }, input, ({ db, user, input }) => towerService.takeOut(db, user, input)));
}
export async function backInUseAction(vehicleId: unknown) {
  return refresh(
    await runAction({ ...EDIT, input: z.string().min(1).max(40) }, vehicleId, ({ db, user, input }) => towerService.backInUse(db, user, input)),
  );
}
export async function openCaseAction(input: unknown) {
  return refresh(await runAction({ ...EDIT, input: openCaseSchema }, input, ({ db, user, input }) => towerService.openCase(db, user, input)));
}
export async function moveCaseAction(input: unknown) {
  return refresh(await runAction({ ...EDIT, input: moveCaseSchema }, input, ({ db, user, input }) => towerService.moveCase(db, user, input)));
}
