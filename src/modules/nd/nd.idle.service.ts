import "server-only";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { readTable, readUpload } from "@/lib/excel";
import { logger } from "@/lib/logger";
import { dateOrNull, nullIfEmpty } from "@/lib/validation";
import { ndSource, ndSourceIsLive } from "./nd.data";
import { dayOrEmpty } from "./nd.fixed";
import { ndFixedService } from "./nd.fixed.service";
import { idleOf, ND_LEAVE_DAYS, ND_TRIP_HISTORY_DAYS, needsDecision, type NdIdleDecision } from "./nd.idle";
import { vehicleKey } from "./nd.source";

/**
 * Every ND vehicle with a device (from the DriveSense vehicle list) and its last trip. The page is /nd/redo?tab=idle.
 * The bot only finds them: a person decides if the device is taken out, stays for good, or is left for now.
 */

const DAY = 86_400_000;
/** Vehicles whose last online time is read in one check (one call each). */
const SEEN_LIMIT = 150;

async function overview(db: AppDb) {
  const [rule, rows] = await Promise.all([
    ndFixedService.rules(db),
    db.ndInstalled.findMany({ where: { isActive: true }, orderBy: { vehicleNo: "asc" } }),
  ]);
  const all = rows.map((r) => ({ ...r, ...idleOf(r, rule) }));
  const waiting = all
    .filter((r) => (r.state === "CHECK" || r.state === "LONG") && needsDecision(r))
    .sort((a, b) => (b.idle ?? 0) - (a.idle ?? 0) || (b.installed ?? 0) - (a.installed ?? 0));
  return {
    rule,
    total: all.length,
    waiting,
    unread: all.filter((r) => r.state === "UNKNOWN").length,
    installedLong: all.filter((r) => (r.installed ?? 0) > rule.installedDays).length,
    readTo: all.reduce<Date | null>((a, r) => (r.tripsTo && (!a || r.tripsTo > a) ? r.tripsTo : a), null),
  };
}

/** Reads the trips and notes the last one of every vehicle. When DriveSense fails, nothing changes. */
async function check(db: AppDb, companyId: string) {
  const rows = await db.ndInstalled.findMany({ where: { isActive: true } });
  if (!rows.length) return { vehicles: 0, waiting: 0 };
  const now = new Date();
  const first = new Date(now.getTime() - ND_TRIP_HISTORY_DAYS * DAY);
  // One day of overlap: a trip can be entered late.
  const from = rows.reduce((a, r) => {
    const need = r.tripsTo ? new Date(Math.max(first.getTime(), r.tripsTo.getTime() - DAY)) : first;
    return need < a ? need : a;
  }, now);
  const trips = await ndSource.tripsStarted(from, now);

  const latest = new Map<string, { at: Date; site: string | null }>();
  const put = (key: string, t: { at: Date; site: string | null }) => {
    if (key && t.at <= now && t.at > (latest.get(key)?.at ?? new Date(0))) latest.set(key, t);
  };
  for (const t of trips) {
    put(vehicleKey(t.vehicleNo), t);
    // The device may have made the trip on another vehicle: then it is in use too.
    if (vehicleKey(t.deviceId)) put(`D:${vehicleKey(t.deviceId)}`, t);
  }
  for (const r of rows) {
    const found = [latest.get(r.key), r.deviceId ? latest.get(`D:${vehicleKey(r.deviceId)}`) : undefined]
      .filter((t) => !!t)
      // A trip from before this device was fitted says nothing about it.
      .filter((t) => !r.installedOn || t.at >= r.installedOn)
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    const newer = found && (!r.lastTripAt || found.at > r.lastTripAt);
    await db.ndInstalled.update({
      where: { id: r.id },
      data: { tripsFrom: r.tripsFrom ?? from, tripsTo: now, ...(newer && { lastTripAt: found.at, lastTripSite: found.site }) },
    });
  }
  await db.$withTx(() => backOnTrips(db));

  // Last online, for the people who decide: only the waiting ones, once a day.
  const { waiting } = await overview(db);
  const ask = waiting.filter((r) => !r.seenCheckedAt || now.getTime() - r.seenCheckedAt.getTime() > DAY).slice(0, SEEN_LIMIT);
  if (ask.length) {
    const seen = await ndSource.deviceReadings(ask.map((r) => r.vehicleNo));
    for (const r of ask) {
      const x = seen.get(r.key);
      if (!x || x.state === "failed") continue;
      await db.ndInstalled.update({ where: { id: r.id }, data: { seenCheckedAt: now, lastSeenAt: x.state === "seen" ? x.at : null } });
    }
  }
  logger.info({ companyId, vehicles: rows.length, trips: trips.length, waiting: waiting.length }, "nd.idle.checked");
  return { vehicles: rows.length, waiting: waiting.length };
}

/** A removal nobody started closes by itself when the vehicle makes a trip again. */
async function backOnTrips(db: AppDb) {
  const open = await db.ndDeviceTask.findMany({ where: { closedAt: null, status: "OPEN", device: { permanent: false } }, include: { device: true } });
  for (const t of open) {
    const row = await db.ndInstalled.findFirst({ where: { key: t.device.key } });
    if (!row?.lastTripAt || row.lastTripAt <= t.openedAt) continue;
    await db.ndDeviceTask.updateMany({
      where: { id: t.id, closedAt: null },
      data: { status: "CLOSED", closedAt: new Date(), closeReason: "BACK_ON_TRIPS", byName: null },
    });
    await db.ndFixedDevice.update({ where: { id: t.device.id }, data: { isActive: false } });
    await db.ndInstalled.update({ where: { id: row.id }, data: { decision: null, quietUntil: null } });
  }
}

/** The DriveSense "Vehicle Information" export, or our own list to mark. Drivers' columns are never read. */
async function importFile(db: AppDb, user: CurrentUser, file: File) {
  const companyId = user.companyId;
  if (!companyId) throw new BadRequestError("Sign in to a company first.");
  const table = await readTable(
    await readUpload(file),
    "Devices",
    {
      vehicle: { header: "Vehicle Number", aliases: ["Vehicle", "Vehicle no", "Plate"], required: true },
      device: { header: "Device No.", aliases: ["Device number", "Device ID", "Device"], required: true },
      installed: { header: "Installation Time", aliases: ["Installed on", "Installation date", "Install date"], required: true },
      fleet: { header: "Fleet/Transport Company", aliases: ["Fleet / transporter", "Fleet", "Transporter"] },
    },
    "The file has no rows.",
    5000,
  );
  const rows = new Map(
    table
      .filter((r) => vehicleKey(r.vehicle) && vehicleKey(r.device))
      .map((r) => [
        vehicleKey(r.vehicle),
        {
          vehicleNo: r.vehicle.trim().toUpperCase().slice(0, 40),
          deviceId: r.device.trim().slice(0, 60),
          fleet: nullIfEmpty(r.fleet.replace(/_/g, " ").trim().slice(0, 120)),
          installedOn: dateOrNull(dayOrEmpty(r.installed)),
        },
      ]),
  );
  if (!rows.size) throw new BadRequestError("No row has both a vehicle and a device number.");
  const had = new Map((await db.ndInstalled.findMany({ where: { key: { in: [...rows.keys()] } } })).map((r) => [r.key, r]));
  const fresh = [...rows].filter(([key]) => !had.has(key));
  let updated = 0;
  await db.$withTx(async () => {
    if (fresh.length) await db.ndInstalled.createMany({ data: fresh.map(([key, r]) => ({ companyId, key, ...r })), skipDuplicates: true });
    for (const [key, r] of rows) {
      const old = had.get(key);
      if (!old) continue;
      const other =
        vehicleKey(old.deviceId) !== vehicleKey(r.deviceId) || (!!r.installedOn && (old.installedOn?.getTime() ?? 0) !== r.installedOn.getTime());
      // An old file must not bring back a device that was taken out; a new device or installation starts again.
      if (!old.isActive && !other) continue;
      await db.ndInstalled.update({
        where: { id: old.id },
        data: {
          vehicleNo: r.vehicleNo,
          deviceId: r.deviceId,
          ...(r.fleet && { fleet: r.fleet }),
          ...(r.installedOn && { installedOn: r.installedOn }),
          ...(other && { isActive: true, lastTripAt: null, lastTripSite: null, tripsFrom: null, tripsTo: null, lastSeenAt: null, seenCheckedAt: null, decision: null, decidedBy: null, decidedAt: null, quietUntil: null }),
        },
      });
      updated++;
    }
  });
  return { added: fresh.length, updated, skipped: table.length - rows.size };
}

/** What the person decided. Only vehicles that are still waiting are changed. */
async function decide(db: AppDb, user: CurrentUser, input: NdIdleDecision) {
  const companyId = user.companyId;
  if (!companyId) throw new BadRequestError("Sign in to a company first.");
  const chosen = new Set(input.ids);
  const rows = (await overview(db)).waiting.filter((r) => chosen.has(r.id));
  if (!rows.length) throw new BadRequestError("These vehicles are no longer waiting. Refresh the page.");
  const now = new Date();
  await db.$withTx(async () => {
    for (const r of rows) {
      if (input.decision !== "LEAVE") {
        const place = { vehicleNo: r.vehicleNo, deviceId: r.deviceId, transporter: r.fleet, site: r.lastTripSite, installedOn: r.installedOn, isActive: true };
        const old = await db.ndFixedDevice.findFirst({ where: { key: r.key } });
        // A device that is followed as permanent already stays with that rule.
        const followed = !!old?.isActive && old.permanent;
        if (!followed) {
          const data = { ...place, permanent: input.decision === "PERMANENT", stage: "WAITING", lastSeenAt: r.lastSeenAt, checkError: null };
          const device = old
            ? await db.ndFixedDevice.update({ where: { id: old.id }, data })
            : await db.ndFixedDevice.create({ data: { companyId, key: r.key, createdById: user.id, ...data } });
          if (input.decision === "REMOVE")
            await db.ndDeviceTask.createMany({
              data: [{ companyId, deviceRefId: device.id, kind: "REMOVAL", offlineDays: r.idle ?? 0, byName: user.fullName }],
              skipDuplicates: true,
            });
        } else if (input.decision === "REMOVE") {
          throw new BadRequestError(`${r.vehicleNo} is on the permanent list. Take it off there first.`);
        }
      }
      await db.ndInstalled.update({
        where: { id: r.id },
        data: {
          decision: input.decision,
          decidedBy: user.fullName,
          decidedAt: now,
          quietUntil: input.decision === "LEAVE" ? new Date(now.getTime() + ND_LEAVE_DAYS * DAY) : null,
        },
      });
    }
  });
  if (input.decision === "REMOVE") await ndFixedService.tellRemoval(db, companyId, rows.map((r) => r.vehicleNo));
  return { done: rows.length };
}

export const ndIdleService = { overview, check, importFile, decide };

/** The hourly check of every company with a vehicle list (worker). Never runs on the dummy data. */
export async function checkInstalledVehicles() {
  if (!ndSourceIsLive()) return;
  const rows = await systemDb("hourly ND trips check").ndInstalled.findMany({
    where: { isActive: true, company: { isActive: true, deletedAt: null } },
    distinct: ["companyId"],
    select: { companyId: true },
  });
  for (const { companyId } of rows) {
    try {
      await check(createDb(tenantContext(companyId, null)), companyId);
    } catch (err) {
      logger.error({ err, companyId }, "nd.idle.check_failed");
    }
  }
}