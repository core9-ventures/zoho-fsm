"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/ds/errors";
import { canWriteDevices, isPortalAdmin } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { recordsService } from "@/modules/ds/records";
import { devicesService, loanFits, type DeviceState } from "./devices.service";
import { repairChecklist, SWAP_STAGES, untickTarget } from "./devices.rules";
import { archiveSchema, deviceSchema, moveSchema, type DeviceInput, type MoveInput } from "./devices.schema";

const done = <T>(r: T) => {
  revalidatePath("/ds", "layout");
  return r;
};

export async function saveDeviceAction(serial: string | null, input: DeviceInput) {
  return done(
    await runAction(
      { access: canWriteDevices, input: z.object({ serial: z.string().nullable(), data: deviceSchema }) },
      { serial, data: input },
      async ({ db, user, input }) => {
        const d = input.serial
          ? await devicesService.update(db, user, input.serial, input.data)
          : await devicesService.create(db, user, input.data);
        return { serial: d.deviceId };
      },
    ),
  );
}

/** Bulk move from Inventory; "from" is the stage the portal shows (derived). */
export async function moveDevicesAction(input: MoveInput) {
  return done(
    await runAction({ access: canWriteDevices, input: moveSchema }, input, async ({ db, user, input }) => {
      const fleet = await loadFleet(user);
      if (input.replacement) {
        // One fitted device out for repair, a Core9 device fitted in its place: the vehicle stays fitted.
        const d = fleet.dmap[input.serials[0]];
        if (input.serials.length !== 1 || d?.stage !== "Installed" || !d.vid)
          throw new BadRequestError("A Core9 device can only replace one device that is fitted on a vehicle.", {
            replacement: ["Select one fitted device"],
          });
        if (!(SWAP_STAGES as readonly string[]).includes(input.to))
          throw new BadRequestError("Send the device to Awaiting Repair or Under Repair to fit a Core9 device.", {
            replacement: ["Only when sending for repair"],
          });
        return recordsService.loanSwap(db, user, fleet, {
          vid: d.vid,
          oldSerial: d.serial,
          newSerial: input.replacement,
          removeTo: input.to,
          reason: input.reason,
          date: fleet.today,
        });
      }
      const states = new Map<string, DeviceState>(
        input.serials.map((s) => {
          const d = fleet.dmap[s];
          return [s, { serial: s, stage: d?.stage ?? null, vid: d?.vid ?? null, location: d?.location ?? null }];
        }),
      );
      return devicesService.bulkMove(db, user, input, states);
    }),
  );
}

/**
 * Fit the Core9 device someone named when the vehicle's device went for repair ("Core9 - 67151502" in the reason):
 * only while it is still pending (vehicle without a device, named device not fitted anywhere).
 */
export async function fitLoanAction(input: { vid: string; oldSerial: string }) {
  return done(
    await runAction(
      { access: canWriteDevices, input: z.object({ vid: z.string().min(1), oldSerial: z.string().min(1) }) },
      input,
      async ({ db, user, input }) => {
        const fleet = await loadFleet(user);
        const fit = (await loanFits(db, fleet)).find((f) => f.vid === input.vid && f.oldSerial === input.oldSerial);
        if (!fit)
          throw new ConflictError("This vehicle already has a device, or the Core9 device is fitted elsewhere.");
        return recordsService.loanSwap(db, user, fleet, {
          vid: fit.vid,
          oldSerial: fit.oldSerial,
          newSerial: fit.newSerial,
          removeTo: fleet.dmap[fit.oldSerial]?.stage ?? "Awaiting Repair",
          reason: fit.reason,
          date: fleet.today,
        });
      },
    ),
  );
}

export async function archiveDeviceAction(serial: string, reason: string) {
  return done(
    await runAction({ access: isPortalAdmin, input: archiveSchema }, { serial, reason }, ({ db, user, input }) =>
      devicesService.archive(db, user, input.serial, input.reason),
    ),
  );
}

const repairTickSchema = z.object({
  serial: z.string().min(1),
  step: z.enum(["removed", "sent", "repaired", "stock", "scrap"]),
  vendor: z.string().trim().max(200).optional().or(z.literal("")),
});

/** Tick a box of a device's repair checklist: it moves to that stage, and the counters follow. */
export async function repairTickAction(input: z.infer<typeof repairTickSchema>) {
  return done(
    await runAction({ access: canWriteDevices, input: repairTickSchema }, input, async ({ db, user, input }) => {
      const fleet = await loadFleet(user);
      const d = fleet.dmap[input.serial];
      if (!d) throw new NotFoundError("Device", input.serial);
      const moves = await db.deviceMove.findMany({
        where: { serial: input.serial },
        orderBy: { at: "desc" },
        take: 20,
      });
      const step = repairChecklist(d.stage, moves)?.steps.find((s) => s.key === input.step);
      if (!step?.canTick)
        throw new ConflictError(
          d.stage === "Installed"
            ? "Take the device out of the vehicle first: log a Device Removal or Replacement record."
            : "That box is not the next one to tick.",
        );
      const cur: DeviceState = {
        serial: d.serial,
        stage: d.stage ?? null,
        vid: d.vid ?? null,
        location: d.location ?? null,
      };
      await devicesService.move(db, user, cur, step.stage, {
        reason: `Repair checklist: ${step.label}`,
        vendor: input.vendor || null,
      });
      return { serial: d.serial, stage: step.stage };
    }),
  );
}

/** Take back the last ticked box. */
export async function repairUntickAction(serial: string) {
  return done(
    await runAction(
      { access: canWriteDevices, input: z.object({ serial: z.string().min(1) }) },
      { serial },
      async ({ db, user, input }) => {
        const fleet = await loadFleet(user);
        const d = fleet.dmap[input.serial];
        if (!d) throw new NotFoundError("Device", input.serial);
        const moves = await db.deviceMove.findMany({
          where: { serial: input.serial },
          orderBy: { at: "desc" },
          take: 20,
        });
        const to = untickTarget(d.stage, moves[0]?.from);
        if (!to) throw new ConflictError("Nothing to take back.");
        const cur: DeviceState = {
          serial: d.serial,
          stage: d.stage ?? null,
          vid: d.vid ?? null,
          location: d.location ?? null,
        };
        await devicesService.move(db, user, cur, to, { reason: "Repair checklist: box taken back" });
        return { serial: d.serial, stage: to };
      },
    ),
  );
}
