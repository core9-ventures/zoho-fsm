import "server-only";
import { randomUUID } from "node:crypto";
import type { CurrentUser } from "@/lib/ds/auth";
import { systemDb, withAuditNote, type AppDb } from "@/lib/ds/db";
import { ConflictError, NotFoundError } from "@/lib/ds/errors";
import type { Fleet } from "@/modules/ds/fleet";
import { moveTarget } from "@/modules/ds/records/records.rules";
import { pendingLoanFits } from "./devices.rules";
import type { DeviceInput, MoveInput } from "./devices.schema";

const toDate = (s?: string) => (s ? new Date(`${s}T00:00:00Z`) : null);
const blank = (s?: string) => (s ? s : null);
// FSM's Device table: ds-job's serial/type/sim are deviceId/deviceType/simNo (src/lib/ds/devices-map.ts).

/** Core9 devices named in repair moves that were never fitted (see pendingLoanFits). */
export async function loanFits(db: AppDb, fleet: Fleet) {
  const moves = await db.deviceMove.findMany({
    where: { serial: { in: Object.keys(fleet.dmap) } },
    orderBy: { at: "desc" },
    select: { serial: true, to: true, vid: true, reason: true, at: true },
  });
  const hasDevice = (vid: string) =>
    (fleet.vmap[vid]?.devices ?? []).some(
      (d) => d.stage === "Installed" && (d.type ?? "DriveSense Device") === "DriveSense Device",
    );
  return pendingLoanFits(moves, fleet.dmap, hasDevice).filter((f) => fleet.vmap[f.vid]);
}

/** The device's current state: stored row, overlaid with what derive() worked out (e.g. installed by a record). */
export type DeviceState = { serial: string; stage: string | null; vid: string | null; location: string | null };

export const devicesService = {
  async create(db: AppDb, user: CurrentUser, input: DeviceInput) {
    // One device register per company (FSM's own stock and every client): a serial is registered only once.
    const exists = await systemDb("ds-device-serial", user.id).device.findFirst({
      where: { companyId: user.client.companyId, deviceId: input.serial },
      select: { customerId: true },
    });
    if (exists)
      throw new ConflictError(
        exists.customerId === user.client.id
          ? `Device ${input.serial} is already registered.`
          : `Device ${input.serial} is already registered in the installation stock or for another client.`,
        { serial: ["Already registered"] },
      );
    return withAuditNote(
      { action: "Registered device", label: input.serial, reason: input.reason, byName: user.fullName },
      () =>
        db.device.create({
          data: {
            companyId: user.client.companyId,
            customerId: user.client.id,
            deviceId: input.serial,
            deviceType: input.type,
            model: blank(input.model),
            ownership: blank(input.ownership),
            supplier: blank(input.supplier),
            stage: input.stage,
            location: blank(input.location) ?? "Core9 store",
            store: blank(input.store),
            notes: blank(input.notes),
            // FSM requires imei and simNo: "" when not known.
            imei: input.imei || "",
            simNo: input.sim || "",
            purchaseDate: toDate(input.purchaseDate),
            warrantyUntil: toDate(input.warrantyUntil),
            source: "PORTAL",
          },
        }),
    );
  },

  async update(db: AppDb, user: CurrentUser, serial: string, input: DeviceInput) {
    const d = await db.device.findFirst({ where: { deviceId: serial } });
    if (!d) throw new NotFoundError("Device", serial);
    // The stage changes only through moves (so every stage change is logged in the move log).
    return withAuditNote({ action: "Updated", label: serial, reason: input.reason, byName: user.fullName }, () =>
      db.device.update({
        where: { id: d.id },
        data: {
          deviceType: input.type,
          model: blank(input.model),
          ownership: blank(input.ownership),
          supplier: blank(input.supplier),
          location: blank(input.location),
          store: blank(input.store),
          notes: blank(input.notes),
          imei: input.imei || "",
          simNo: input.sim || "",
          purchaseDate: toDate(input.purchaseDate),
          warrantyUntil: toDate(input.warrantyUntil),
        },
      }),
    );
  },

  async archive(db: AppDb, user: CurrentUser, serial: string, reason: string) {
    const d = await db.device.findFirst({ where: { deviceId: serial } });
    if (!d) throw new NotFoundError("Device", serial);
    return withAuditNote({ action: "Archived device", label: serial, reason, byName: user.fullName }, () =>
      db.device.update({ where: { id: d.id }, data: { archived: true } }),
    );
  },

  /**
   * Registers a device a record names that is not in the register yet (legacy forms.js:209 ensure()).
   * Returns the state to continue from.
   */
  async ensure(
    db: AppDb,
    user: CurrentUser,
    serial: string,
    reason: string,
    ownership?: string,
  ): Promise<DeviceState | null> {
    const d = await db.device.findFirst({ where: { deviceId: serial } });
    if (d) return null;
    await withAuditNote({ action: "Registered device", label: serial, reason, byName: user.fullName }, () =>
      db.device.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          deviceId: serial,
          deviceType: "DriveSense Device",
          imei: "",
          simNo: "",
          stage: "Available",
          location: "Core9 store",
          ownership: blank(ownership),
          source: "PORTAL",
        },
      }),
    );
    return { serial, stage: "Available", vid: null, location: "Core9 store" };
  },

  /** A record says who owns the device it fitted: keep the register in step (logged). */
  async setOwnership(db: AppDb, user: CurrentUser, serial: string, ownership: string, reason: string) {
    const d = await db.device.findFirst({ where: { deviceId: serial } });
    if (!d || d.ownership === ownership) return;
    await withAuditNote(
      { action: `Owner ${d.ownership || "not recorded"} → ${ownership}`, label: serial, reason, byName: user.fullName },
      () => db.device.update({ where: { id: d.id }, data: { ownership } }),
    );
  },

  /**
   * Moves one device to a stage and logs the move (legacy core.js:232-240 moveDevice). `current` is the device's
   * state as the portal shows it (derived), so a device installed by a record moves from "Installed".
   */
  async move(
    db: AppDb,
    user: CurrentUser,
    current: DeviceState,
    to: string,
    o: {
      vid?: string | null;
      reason?: string;
      vendor?: string | null;
      location?: string | null;
      recordCode?: string;
      batch?: string;
      event?: string;
    },
  ): Promise<DeviceState> {
    const d = await db.device.findFirst({ where: { deviceId: current.serial } });
    if (!d) throw new NotFoundError("Device", current.serial);
    const next = moveTarget(current, to, { vid: o.vid, location: o.location });
    await withAuditNote(
      {
        action: `Moved ${current.stage ?? "—"} → ${to}`,
        label: current.serial,
        reason: o.reason,
        byName: user.fullName,
      },
      async () => {
        await db.device.update({
          where: { id: d.id },
          data: {
            stage: next.stage,
            vid: next.vid,
            location: next.location,
            ...(o.vendor ? { repairVendor: o.vendor } : {}),
          },
        });
        await db.deviceMove.create({
          data: {
            companyId: user.client.companyId,
            customerId: user.client.id,
            code: `mv-${randomUUID()}`,
            at: new Date(),
            byName: user.fullName,
            serial: current.serial,
            from: current.stage,
            to,
            vid: next.vid ?? o.vid ?? current.vid,
            reason: o.reason ?? null,
            vendor: o.vendor ?? null,
            location: next.location,
            recordCode: o.recordCode ?? null,
            batch: o.batch ?? null,
            event: o.event ?? to,
          },
        });
      },
    );
    return { serial: current.serial, ...next };
  },

  /** Bulk move from Inventory (legacy forms.js:282-292). All or nothing. */
  async bulkMove(db: AppDb, user: CurrentUser, input: MoveInput, states: Map<string, DeviceState>) {
    const batch = `b-${randomUUID().slice(0, 8)}`;
    return db.$withTx(async () => {
      for (const serial of input.serials) {
        const cur = states.get(serial);
        if (!cur) throw new NotFoundError("Device", serial);
        if (cur.stage === input.to) continue;
        await devicesService.move(db, user, cur, input.to, {
          reason: input.reason,
          vendor: input.vendor || null,
          location: input.location || null,
          batch,
        });
      }
      return { moved: input.serials.length, batch };
    });
  },
};
