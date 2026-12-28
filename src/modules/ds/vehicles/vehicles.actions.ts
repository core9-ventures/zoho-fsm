"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import type { CurrentUser } from "@/lib/ds/auth";
import { ForbiddenError } from "@/lib/ds/errors";
import { canWrite, canWriteRecords, isPortalAdmin } from "@/lib/ds/permissions";
import type { DeviceState } from "./vehicles.service";
import { loadFleet } from "@/modules/ds/fleet";
import { vehiclesService } from "./vehicles.service";
import { vehicleSchema, type VehicleInput } from "./vehicles.schema";

const done = <T>(r: T) => {
  revalidatePath("/ds", "layout");
  return r;
};

/** Add (code null) or edit a vehicle. Old portal: saving a vehicle needs `create` (S.canWrite). */
export async function saveVehicleAction(code: string | null, input: VehicleInput, removed = false) {
  return done(
    await runAction(
      { access: canWriteRecords, input: z.object({ code: z.string().nullable(), data: vehicleSchema, removed: z.boolean() }) },
      { code, data: input, removed },
      async ({ db, user, input }) => {
        if (input.removed && !isPortalAdmin(user)) throw new ForbiddenError("Only an admin can add a removed vehicle.");
        const v = input.code
          ? await vehiclesService.update(db, user, input.code, input.data)
          : await vehiclesService.create(db, user, input.data, input.removed);
        return { code: v.code };
      },
    ),
  );
}

export async function setHardwareAction(code: string, item: string, on: boolean) {
  return done(
    await runAction(
      { access: canWrite, input: z.object({ code: z.string(), item: z.string().max(60), on: z.boolean() }) },
      { code, item, on },
      ({ db, user, input }) => vehiclesService.setHardware(db, user, input.code, input.item, input.on),
    ),
  );
}

export async function setCoilingAction(code: string, isDone: boolean) {
  return done(
    await runAction(
      { access: canWrite, input: z.object({ code: z.string(), done: z.boolean() }) },
      { code, done: isDone },
      ({ db, user, input }) => vehiclesService.setCoiling(db, user, input.code, input.done),
    ),
  );
}

/** Archiving a vehicle is an admin action (legacy forms.js:258). */
export async function archiveVehicleAction(code: string, reason: string, restore = false) {
  return done(
    await runAction(
      {
        access: isPortalAdmin,
        input: z.object({ code: z.string(), reason: z.string().trim().min(4).max(500), restore: z.boolean() }),
      },
      { code, reason, restore },
      ({ db, user, input }) =>
        input.restore
          ? vehiclesService.restore(db, user, input.code, input.reason)
          : vehiclesService.archive(db, user, input.code, input.reason),
    ),
  );
}

/** Deleting is for good, so only a Super Admin may do it. */
const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";
const codesSchema = z.array(z.string().min(1).max(40)).min(1).max(2000);

/** Devices fitted now on each vehicle, as the portal shows them (derived). */
async function fittedOn(user: CurrentUser) {
  const fleet = await loadFleet(user);
  const out = new Map<string, DeviceState[]>();
  for (const d of Object.values(fleet.dmap))
    if (d.stage === "Installed" && d.vid)
      out.set(d.vid, [
        ...(out.get(d.vid) ?? []),
        { serial: d.serial, stage: d.stage, vid: d.vid, location: d.location ?? null },
      ]);
  return out;
}

/** What a delete would take with it, before anything is changed. */
export async function deletePreviewAction(codes: string[]) {
  return runAction({ access: superAdmin, input: codesSchema }, codes, async ({ db, user, input }) => {
    const fitted = await fittedOn(user);
    return vehiclesService.deletePreview(
      db,
      input,
      new Map([...fitted].map(([vid, ds]) => [vid, ds.map((d) => d.serial)])),
    );
  });
}

/** Delete vehicles for good (a few at a time from the page); each one succeeds or fails on its own. */
export async function deleteVehiclesAction(codes: string[], reason: string, withDevices: boolean) {
  return done(
    await runAction(
      {
        access: superAdmin,
        input: z.object({
          codes: z.array(z.string().min(1).max(40)).min(1).max(100),
          reason: z.string().trim().min(4).max(500),
          withDevices: z.boolean(),
        }),
      },
      { codes, reason, withDevices },
      async ({ db, user, input }) => {
        const fitted = await fittedOn(user);
        const deleted: string[] = [];
        const failed: { code: string; error: string }[] = [];
        for (const code of input.codes) {
          try {
            await vehiclesService.remove(db, user, code, input.reason, {
              withDevices: input.withDevices,
              fitted: fitted.get(code) ?? [],
            });
            deleted.push(code);
          } catch (e) {
            failed.push({ code, error: e instanceof Error ? e.message : "Could not delete" });
          }
        }
        return { deleted, failed };
      },
    ),
  );
}
