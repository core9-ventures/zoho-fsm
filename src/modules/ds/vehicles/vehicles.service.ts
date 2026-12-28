import "server-only";
import { Prisma } from "@prisma/client";
import type { CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";
import { isTopAdmin } from "@/lib/roles";
import { devicesService, type DeviceState } from "@/modules/ds/devices/devices.service";
export type { DeviceState };
import { regionFromCity } from "@/modules/ds/fleet/derive";
import { deletedId, plateId, UNINSTALLED } from "./vehicles.rules";
import type { VehicleInput } from "./vehicles.schema";

export { plateId };
const blank = (s?: string) => (s ? s : null);
/** The region typed, else the one the city belongs to. */
const regionOf = (i: Pick<VehicleInput, "region" | "city">) => i.region || regionFromCity(i.city) || null;

export const vehiclesService = {
  /**
   * legacy forms.js:241-261 new vehicle: it joins the register as a portal-created vehicle. `removed` adds one that
   * has left already: its records can be kept, and it counts nowhere.
   */
  async create(db: AppDb, user: CurrentUser, input: VehicleInput, removed = false) {
    const code = plateId(input.plate);
    if (!code) throw new ConflictError("Enter a plate number.", { plate: ["Enter a plate number"] });
    const exists = await db.vehicle.findFirst({ where: { code }, select: { id: true, archived: true } });
    if (exists?.archived)
      throw new ConflictError(`${input.plate} is a removed vehicle. Open it under Vehicles, Removed, and press Bring back.`, {
        plate: ["It is a removed vehicle"],
      });
    if (exists) throw new ConflictError(`${input.plate} is already in the fleet.`, { plate: ["Already in the fleet"] });
    return withAuditNote(
      { action: removed ? "Added a removed vehicle" : "Added a vehicle", label: input.plate, reason: input.reason, byName: user.fullName },
      () =>
        db.vehicle.create({
          data: {
            companyId: user.client.companyId,
            customerId: user.client.id,
            code,
            plate: input.plate.toUpperCase(),
            fleet: blank(input.fleet),
            transporter: blank(input.transporter),
            region: regionOf(input),
            city: blank(input.city),
            vehicleType: blank(input.vehicleType),
            make: blank(input.make),
            model: blank(input.model),
            year: blank(input.year),
            remarks: blank(input.remarks),
            status: "Active",
            inRegister: true,
            created: true,
            ...(removed && { archived: true, archivedReason: input.reason || "Added as a removed vehicle" }),
            source: "PORTAL",
          },
        }),
    );
  },

  async update(db: AppDb, user: CurrentUser, code: string, input: VehicleInput) {
    const v = await db.vehicle.findFirst({ where: { code } });
    if (!v) throw new NotFoundError("Vehicle", code);
    // Another fleet is a move (modules/ds/moves). Filling in a missing one is not.
    if (v.fleet && blank(input.fleet) !== v.fleet && !isTopAdmin(user.fsm))
      throw new ForbiddenError("Only an admin can move a vehicle to another fleet.");
    return withAuditNote({ action: "Updated", label: v.plate, reason: input.reason, byName: user.fullName }, () =>
      db.vehicle.update({
        where: { id: v.id },
        data: {
          fleet: blank(input.fleet),
          transporter: blank(input.transporter),
          region: regionOf(input),
          city: blank(input.city),
          vehicleType: blank(input.vehicleType),
          make: blank(input.make),
          model: blank(input.model),
          year: blank(input.year),
          remarks: blank(input.remarks),
        },
      }),
    );
  },

  /**
   * Generic change used by record effects and the vehicle page (legacy core.js:218-224 saveVehicle): `hw` ticks are
   * merged, and a hand-set tick is remembered in `hwSet` so the defaults (NLC back camera…) no longer override it.
   */
  async change(
    db: AppDb,
    user: CurrentUser,
    code: string,
    changes: Record<string, unknown>,
    note: { action: string; reason?: string },
  ) {
    const v = await db.vehicle.findFirst({ where: { code } });
    if (!v) throw new NotFoundError("Vehicle", code);
    const data: Prisma.VehicleUpdateInput = {};
    for (const [k, val] of Object.entries(changes)) {
      if (k === "hw") data.hw = { ...((v.hw ?? {}) as object), ...(val as object) } as Prisma.InputJsonValue;
      else if (k === "hwSet")
        data.hwSet = { ...((v.hwSet ?? {}) as object), ...(val as object) } as Prisma.InputJsonValue;
      else (data as Record<string, unknown>)[k] = val;
    }
    return withAuditNote({ action: note.action, label: v.plate, reason: note.reason, byName: user.fullName }, () =>
      db.vehicle.update({ where: { id: v.id }, data }),
    );
  },

  /** A hardware tick on the vehicle page (legacy app.js:157 data-hwset). */
  setHardware(db: AppDb, user: CurrentUser, code: string, item: string, on: boolean) {
    return vehiclesService.change(
      db,
      user,
      code,
      { hw: { [item]: on }, hwSet: { [item]: on } },
      { action: `${on ? "Ticked" : "Unticked"} ${item}` },
    );
  },

  /** Back-camera wire coiling SOP done or pending (legacy app.js:158 data-coil). */
  setCoiling(db: AppDb, user: CurrentUser, code: string, done: boolean) {
    return vehiclesService.change(
      db,
      user,
      code,
      { backRedo: done ? "Yes" : "No" },
      { action: "Updated back camera coiling" },
    );
  },

  /** Archive = "Remove" on screen: out of every vehicle list and counter, records kept (legacy forms.js:258). */
  archive(db: AppDb, user: CurrentUser, code: string, reason: string) {
    return vehiclesService.change(
      db,
      user,
      code,
      { archived: true, archivedReason: reason },
      { action: "Removed a vehicle", reason },
    );
  },

  /** "Bring back": also for a vehicle that a visit marked as uninstalled. */
  async restore(db: AppDb, user: CurrentUser, code: string, reason: string) {
    const v = await db.vehicle.findFirst({ where: { code }, select: { status: true } });
    return vehiclesService.change(
      db,
      user,
      code,
      { archived: false, archivedReason: null, ...(v?.status === UNINSTALLED && { status: "Active", created: true }) },
      { action: "Brought back a vehicle", reason },
    );
  },

  /**
   * What deleting these vehicles would take with it: their jobs and the devices fitted now. Vehicles with a job on an
   * invoice cannot be deleted (the invoice must keep its lines).
   */
  async deletePreview(db: AppDb, codes: string[], fitted: Map<string, string[]>) {
    const vehicles = await db.vehicle.findMany({
      where: { code: { in: codes } },
      select: { code: true, plate: true, fleet: true, transporter: true },
    });
    const jobs = await db.serviceRecord.groupBy({ by: ["vid"], where: { vid: { in: codes } }, _count: true });
    const billed = await db.serviceRecord.findMany({
      where: { vid: { in: codes }, invoiceId: { not: null } },
      select: { vid: true },
      distinct: ["vid"],
    });
    const jobCount = new Map(jobs.map((j) => [j.vid, j._count]));
    const billedSet = new Set(billed.map((b) => b.vid));
    const found = new Set(vehicles.map((v) => v.code));
    return {
      vehicles: vehicles.map((v) => ({
        ...v,
        jobs: jobCount.get(v.code) ?? 0,
        devices: fitted.get(v.code) ?? [],
        billed: billedSet.has(v.code),
      })),
      missing: codes.filter((c) => !found.has(c)),
    };
  },

  /**
   * Delete a vehicle for good: it leaves every list, counter, report and the Archived tab, with its jobs and device
   * moves. Devices fitted on it are deleted too, or taken off it ("Removed") to be used again. The plate can be added
   * again later. Kept in the activity log.
   */
  async remove(
    db: AppDb,
    user: CurrentUser,
    code: string,
    reason: string,
    o: { withDevices: boolean; fitted: DeviceState[] },
  ) {
    const v = await db.vehicle.findFirst({ where: { code } });
    if (!v) throw new NotFoundError("Vehicle", code);
    const records = await db.serviceRecord.findMany({
      where: { vid: code },
      select: { id: true, code: true, invoiceId: true },
    });
    if (records.some((r) => r.invoiceId))
      throw new ConflictError(`${v.plate} has jobs on an invoice, so it cannot be deleted. Remove it instead: its records are kept.`);
    const at = new Date();
    return db.$withTx(() =>
      withAuditNote(
        {
          action: o.withDevices ? "Deleted a vehicle and its devices" : "Deleted a vehicle",
          label: v.plate,
          reason,
          byName: user.fullName,
        },
        async () => {
          for (const r of records)
            await db.serviceRecord.update({ where: { id: r.id }, data: { code: deletedId(r.code, at), deletedAt: at } });
          await db.deviceMove.deleteMany({ where: { vid: code } });
          await db.lifecycleEvent.deleteMany({ where: { vid: code } });
          for (const d of o.fitted) {
            if (o.withDevices) {
              await db.deviceMove.deleteMany({ where: { serial: d.serial } });
              await db.lifecycleEvent.deleteMany({ where: { serial: d.serial } });
              const row = await db.device.findFirst({ where: { deviceId: d.serial }, select: { id: true } });
              if (row)
                await db.device.update({
                  where: { id: row.id },
                  data: { deviceId: deletedId(d.serial, at), deletedAt: at },
                });
            } else {
              await devicesService.move(db, user, d, "Removed", {
                reason: `Vehicle ${v.plate} deleted: ${reason}`,
                event: "Removed",
              });
            }
          }
          return db.vehicle.update({ where: { id: v.id }, data: { code: deletedId(code, at), deletedAt: at } });
        },
      ),
    );
  },
};
