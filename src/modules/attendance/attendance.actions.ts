"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { officeEndSchema, placeSchema, ruleSchema, type PlaceInput } from "./attendance.schema";
import { attendanceService } from "./attendance.service";
import { runAction } from "@/lib/action";
import { idParam } from "@/lib/validation";

const EDIT = { roles: ["ADMIN", "DISPATCHER"], permission: "attendance:edit" } as const;

const fresh = <T extends { ok: boolean }>(res: T) => {
  if (res.ok) revalidatePath("/attendance", "layout");
  return res;
};

export async function savePlaceAction(input: PlaceInput) {
  return fresh(await runAction({ ...EDIT, input: placeSchema }, input, ({ db, user, input }) => attendanceService.savePlace(db, user, input)));
}

export async function removePlaceAction(id: string) {
  return fresh(await runAction({ ...EDIT, input: z.object({ id: idParam }) }, { id }, ({ db, input }) => attendanceService.removePlace(db, input.id)));
}

/** Switches the location check of one technician off (with a reason) or on again. */
export async function setLocationCheckAction(input: z.input<typeof ruleSchema>) {
  return fresh(await runAction({ ...EDIT, input: ruleSchema }, input, ({ db, user, input }) => attendanceService.setRule(db, user, input)));
}

export async function endAttendanceAction(id: string, time: string) {
  return fresh(await runAction({ ...EDIT, input: officeEndSchema }, { id, time }, ({ db, user, input }) => attendanceService.endByOffice(db, user, input.id, input.time)));
}
