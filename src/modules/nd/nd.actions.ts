"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/action";
import { logger } from "@/lib/logger";
import { ndSourceIsLive } from "./nd.data";
import { ndFixedPasteSchema, ndFixedRuleSchema, ndTaskActionSchema } from "./nd.fixed";
import { ndFixedService } from "./nd.fixed.service";
import { ndIdleDecisionSchema } from "./nd.idle";
import { ndIdleService } from "./nd.idle.service";
import { ndTestConfigSchema } from "./nd.schema";
import { ndService } from "./nd.service";

/** Admin saves the ND test settings (which checks run, names, limits, fixes, tries). */
export async function saveNdTestConfigAction(input: unknown) {
  const res = await runAction({ roles: ["ADMIN"], permission: "nd:edit", input: ndTestConfigSchema }, input, ({ db, user, input }) =>
    ndService.saveTestConfig(db, user, input),
  );
  if (res.ok) revalidatePath("/nd/settings");
  return res;
}

/** Admin puts the ND test settings back to the defaults. */
export async function resetNdTestConfigAction() {
  const res = await runAction({ roles: ["ADMIN"], permission: "nd:edit", input: z.object({}).optional() }, undefined, ({ db, user }) =>
    ndService.resetTestConfig(db, user),
  );
  if (res.ok) revalidatePath("/nd/settings");
  return res;
}

/** Admin chooses the plants ND follows (an empty list: every plant). */
export async function saveTrackedSitesAction(input: unknown) {
  const res = await runAction(
    { roles: ["ADMIN"], permission: "nd:edit", input: z.array(z.string().trim().min(1).max(40)).max(500) },
    input,
    ({ db, user, input }) => ndService.saveTrackedSites(db, user, input),
  );
  if (res.ok) revalidatePath("/nd", "layout");
  return res;
}

// Redo and removal (/nd/redo): the permanent devices and their tasks.
const OFFICE = ["ADMIN", "DISPATCHER"] as const;
const REDO_PAGE = "/nd/redo";

export async function addFixedDevicesAction(input: unknown) {
  const res = await runAction({ roles: OFFICE, permission: "nd:create", input: ndFixedPasteSchema }, input, ({ db, user, input }) =>
    ndFixedService.addLines(db, user, input.text),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

export async function importFixedDevicesAction(form: FormData) {
  const file = z.custom<File>((f) => f instanceof File && f.size > 0, "Choose an Excel file.");
  const res = await runAction({ roles: OFFICE, permission: "nd:create", input: file }, form.get("file"), ({ db, user, input }) =>
    ndFixedService.importFile(db, user, input),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

export async function takeOffFixedDeviceAction(id: unknown) {
  const res = await runAction({ roles: OFFICE, permission: "nd:edit", input: z.string().min(1).max(40) }, id, ({ db, user, input }) =>
    ndFixedService.takeOff(db, user, input),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

export async function ndDeviceTaskAction(input: unknown) {
  const res = await runAction({ roles: OFFICE, permission: "nd:edit", input: ndTaskActionSchema }, input, ({ db, user, input }) =>
    ndFixedService.taskAction(db, user, input),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

export async function saveFixedRuleAction(input: unknown) {
  const res = await runAction({ roles: ["ADMIN"], permission: "nd:edit", input: ndFixedRuleSchema }, input, ({ db, user, input }) =>
    ndFixedService.saveRules(db, user, input),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

/** Installed long ago, no trips: the vehicle list, and what a person decides. */
export async function importInstalledVehiclesAction(form: FormData) {
  const file = z.custom<File>((f) => f instanceof File && f.size > 0, "Choose an Excel file.");
  const res = await runAction({ roles: OFFICE, permission: "nd:create", input: file }, form.get("file"), ({ db, user, input }) =>
    ndIdleService.importFile(db, user, input),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

export async function decideIdleVehiclesAction(input: unknown) {
  const res = await runAction({ roles: OFFICE, permission: "nd:edit", input: ndIdleDecisionSchema }, input, ({ db, user, input }) =>
    ndIdleService.decide(db, user, input),
  );
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}

/** Checks the devices now. A long list goes on after the answer, so the click does not wait for minutes. */
export async function checkFixedDevicesAction() {
  const res = await runAction({ roles: OFFICE, permission: "nd:edit", input: z.undefined() }, undefined, async ({ db, user }) => {
    if (ndSourceIsLive()) after(() => ndIdleService.check(db, user.companyId!).catch((err) => logger.error({ err }, "nd.idle.check_failed")));
    const n = await db.ndFixedDevice.count({ where: { isActive: true, permanent: true } });
    if (n <= 40) return { running: false as const, ...(await ndFixedService.check(db, user.companyId!)) };
    after(() => ndFixedService.check(db, user.companyId!).catch((err) => logger.error({ err }, "nd.fixed.check_failed")));
    return { running: true as const, devices: n };
  });
  if (res.ok) revalidatePath(REDO_PAGE);
  return res;
}
