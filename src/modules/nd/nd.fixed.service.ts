import "server-only";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, NotFoundError } from "@/lib/errors";
import { readTable, readUpload } from "@/lib/excel";
import { logger } from "@/lib/logger";
import { dateOrNull, nullIfEmpty } from "@/lib/validation";
import { ndSource, ndSourceIsLive } from "./nd.data";
import {
  dayOrEmpty,
  fixedKey,
  ND_FIXED_DEFAULTS,
  offlineDays,
  parseFixedLines,
  stageFor,
  taskStep,
  type NdDeviceReading,
  type NdFixedInput,
  type NdFixedRuleInput,
  type NdFixedStage,
  type NdTaskAction,
  type NdTaskKind,
} from "./nd.fixed";
import { ND_INSTALLED_DAYS } from "./nd.idle";
import { ND_SILENT_TYPES } from "./nd.schema";
import { pkTimeAgo, vehicleKey } from "./nd.source";

/**
 * Permanent ND devices: the list, the bot's check (when was each one last online?) and the redo and removal tasks.
 * The page is /nd/redo; the worker runs the check every hour when DriveSense is connected.
 */

const PAGE = "/nd/redo";
const pkDate = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`);

export type NdCheckSummary = { checked: number; noAnswer: number; notFound: number; redo: number; removal: number; backOnline: number };

async function rules(db: AppDb) {
  const row = await db.ndFixedRule.findFirst();
  return {
    redoDays: row?.redoDays ?? ND_FIXED_DEFAULTS.redoDays,
    removalDays: row?.removalDays ?? ND_FIXED_DEFAULTS.removalDays,
    installedDays: row?.installedDays ?? ND_INSTALLED_DAYS,
    redoUserIds: row?.redoUserIds ?? [],
    removalUserIds: row?.removalUserIds ?? [],
  };
}

/** The people who can be told: active Admins and Dispatchers. */
const staff = (db: AppDb) =>
  db.user.findMany({
    where: { role: { in: ["ADMIN", "DISPATCHER"] }, isActive: true },
    select: { id: true, fullName: true, roleTitle: true },
    orderBy: { fullName: "asc" },
  });

/** Tells the chosen people about new tasks (everybody in the office when none is chosen, or none of them is active). */
async function tell(db: AppDb, companyId: string, kind: NdTaskKind, chosen: string[], vehicles: string[], why: string) {
  if (!vehicles.length) return;
  const all = await staff(db);
  const picked = all.filter((u) => chosen.includes(u.id));
  const n = vehicles.length;
  const what = `${n} device${n === 1 ? "" : "s"}`;
  const list = vehicles.slice(0, 5).join(", ") + (n > 5 ? ` and ${n - 5} more` : "");
  await db.notification.createMany({
    data: (picked.length ? picked : all).map((u) => ({
      companyId,
      userId: u.id,
      title: kind === "REDO" ? `Redo needed: ${what}` : `Remove ${what}`,
      body: `${list}: ${why}.`,
      link: `${PAGE}?tab=${kind.toLowerCase()}`,
    })),
  });
}

/** Finds the vehicle of the devices listed by device number only (DriveSense is slow here, so three at a time). */
async function findVehicles(db: AppDb, rows: { id: string; deviceId: string }[]) {
  const queue = [...rows];
  const worker = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      const plate = await ndSource.plateOfDevice(row.deviceId).catch(() => undefined);
      const data =
        plate === undefined
          ? { checkError: "DriveSense did not answer. The device is tried again at the next check." }
          : plate === null
            ? { stage: "NOT_FOUND", checkedAt: new Date(), checkError: "DriveSense shows this device on no vehicle." }
            : { vehicleNo: plate.toUpperCase(), checkError: null };
      await db.ndFixedDevice.update({ where: { id: row.id }, data });
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
}

async function check(db: AppDb, companyId: string): Promise<NdCheckSummary> {
  const sum: NdCheckSummary = { checked: 0, noAnswer: 0, notFound: 0, redo: 0, removal: 0, backOnline: 0 };
  const rule = await rules(db);
  const unnamed = await db.ndFixedDevice.findMany({ where: { isActive: true, permanent: true, vehicleNo: "" }, select: { id: true, deviceId: true } });
  await findVehicles(db, unnamed);
  const devices = await db.ndFixedDevice.findMany({
    where: { isActive: true, permanent: true, vehicleNo: { not: "" } },
    include: { tasks: { where: { closedAt: null }, take: 1 } },
  });
  if (!devices.length) return sum;

  const readings = await ndSource.deviceReadings(devices.map((d) => d.vehicleNo));
  const now = new Date();
  const of = (d: (typeof devices)[number]): NdDeviceReading => readings.get(vehicleKey(d.vehicleNo)) ?? { state: "failed" };

  // Second look before anyone is sent out: a newer alert (Hetu first, then DriveSense) also proves the device is online.
  const alive = new Map<string, Date>();
  const quiet = devices.filter((d) => {
    const x = of(d);
    return x.state === "never" || (x.state === "seen" && now.getTime() - x.at.getTime() > rule.redoDays * 86_400_000);
  });
  if (quiet.length) {
    const since = pkTimeAgo(rule.redoDays * 24 * 60);
    const alerts = await ndSource
      .latestAlerts(quiet.map((d) => d.vehicleNo), ND_SILENT_TYPES, since)
      .catch((err) => {
        logger.warn({ err }, "nd.fixed.alerts_not_read");
        return new Map<string, string | null>();
      });
    for (const [key, at] of alerts) alive.set(key, pkDate(at ?? since));
  }

  const told: Record<NdTaskKind, string[]> = { REDO: [], REMOVAL: [] };
  for (const d of devices) {
    const x = of(d);
    if (x.state === "failed") {
      sum.noAnswer++;
      await db.ndFixedDevice.update({
        where: { id: d.id },
        data: { checkError: "DriveSense did not answer. The vehicle is tried again at the next check." },
      });
      continue;
    }
    if (x.state === "not-found") {
      sum.notFound++;
      await db.ndFixedDevice.update({
        where: { id: d.id },
        data: { stage: "NOT_FOUND", checkedAt: now, checkError: "DriveSense does not know this vehicle number." },
      });
      continue;
    }
    sum.checked++;
    const alert = alive.get(vehicleKey(d.vehicleNo));
    const seen = x.state === "seen" ? x.at : null;
    const lastSeenAt = alert && (!seen || alert > seen) ? alert : seen;
    const days = offlineDays({ ...d, lastSeenAt }, now);
    const stage = stageFor(days, rule);
    await db.ndFixedDevice.update({
      where: { id: d.id },
      data: { stage, lastSeenAt, liveDeviceId: x.deviceId ?? null, checkedAt: now, checkError: null },
    });
    const open = d.tasks[0] ?? null;
    const step = taskStep(open, stage);
    if (open && step.close) {
      const closed = await db.ndDeviceTask.updateMany({
        where: { id: open.id, closedAt: null },
        data: { status: "CLOSED", closedAt: now, closeReason: step.close, byName: null },
      });
      if (step.close === "BACK_ONLINE") sum.backOnline += closed.count;
    }
    if (step.create) {
      // skipDuplicates: when two checks run together, the database keeps one open task and only one check tells people.
      const made = await db.ndDeviceTask.createMany({
        data: [{ companyId, deviceRefId: d.id, kind: step.create, offlineDays: days }],
        skipDuplicates: true,
      });
      if (made.count) told[step.create].push(d.vehicleNo);
    }
  }
  sum.redo = told.REDO.length;
  sum.removal = told.REMOVAL.length;
  await tell(db, companyId, "REDO", rule.redoUserIds, told.REDO, `offline for more than ${rule.redoDays} days`);
  await tell(db, companyId, "REMOVAL", rule.removalUserIds, told.REMOVAL, `offline for more than ${rule.removalDays} days`);
  logger.info({ companyId, ...sum }, "nd.fixed.checked");
  return sum;
}

async function add(db: AppDb, user: CurrentUser, input: NdFixedInput[]) {
  const companyId = user.companyId;
  if (!companyId) throw new BadRequestError("Sign in to a company first.");
  // The last line wins when a vehicle is in the list twice.
  const rows = [...new Map(input.map((r) => [fixedKey(r), r])).entries()];
  const had = new Map(
    (await db.ndFixedDevice.findMany({ where: { key: { in: rows.map(([k]) => k) } }, select: { id: true, key: true, isActive: true } })).map(
      (d) => [d.key, d],
    ),
  );
  let added = 0;
  let updated = 0;
  await db.$withTx(async () => {
    const fresh = rows.filter(([key]) => !had.has(key));
    if (fresh.length) {
      added = (
        await db.ndFixedDevice.createMany({
          data: fresh.map(([key, r]) => ({
            companyId,
            key,
            vehicleNo: r.vehicleNo,
            deviceId: r.deviceId,
            site: nullIfEmpty(r.site),
            transporter: nullIfEmpty(r.transporter),
            installedOn: dateOrNull(r.installedOn ?? ""),
            createdById: user.id,
          })),
          skipDuplicates: true,
        })
      ).count;
    }
    for (const [key, r] of rows) {
      const old = had.get(key);
      if (!old) continue;
      // Empty cells keep what is stored. A device that was removed and is listed again starts new.
      await db.ndFixedDevice.update({
        where: { id: old.id },
        data: {
          ...(r.deviceId && { deviceId: r.deviceId }),
          ...(r.site && { site: r.site }),
          ...(r.transporter && { transporter: r.transporter }),
          ...(r.installedOn && { installedOn: dateOrNull(r.installedOn) }),
          permanent: true,
          ...(!old.isActive && { isActive: true, stage: "WAITING", lastSeenAt: null, checkedAt: null, checkError: null, createdAt: new Date() }),
        },
      });
      updated++;
    }
  });
  return { added, updated };
}

export const ndFixedService = {
  rules,
  staff,
  check,

  /** Tells the removals team about devices a person sent to them (no trips). */
  async tellRemoval(db: AppDb, companyId: string, vehicles: string[]) {
    await tell(db, companyId, "REMOVAL", (await rules(db)).removalUserIds, vehicles, "installed long ago, and no trips");
  },

  /** Everything the page shows. */
  async overview(db: AppDb) {
    const [rule, devices, tasks, people] = await Promise.all([
      rules(db),
      db.ndFixedDevice.findMany({ where: { isActive: true, permanent: true }, orderBy: [{ vehicleNo: "asc" }, { deviceId: "asc" }] }),
      db.ndDeviceTask.findMany({ where: { closedAt: null }, include: { device: true }, orderBy: { openedAt: "asc" } }),
      staff(db),
    ]);
    const closed = await db.ndDeviceTask.findMany({
      where: { closedAt: { not: null } },
      include: { device: true },
      orderBy: { closedAt: "desc" },
      take: 200,
    });
    return { rule, people, closed, tasks, devices: devices.map((d) => ({ ...d, stage: d.stage as NdFixedStage, days: offlineDays(d) })) };
  },

  async addLines(db: AppDb, user: CurrentUser, text: string) {
    const { rows, skipped } = parseFixedLines(text);
    if (!rows.length) throw new BadRequestError("No line could be used. Write one vehicle per line: vehicle, device number, installation date.");
    return { ...(await add(db, user, rows)), skipped: skipped.length };
  },

  /** Excel: Vehicle and Device number, and optionally site, transporter, date and "Permanent? (Yes/No)" (only Yes is added). */
  async importFile(db: AppDb, user: CurrentUser, file: File) {
    const table = await readTable(
      await readUpload(file),
      "Devices",
      {
        vehicle: { header: "Vehicle", aliases: ["Vehicle no", "Vehicle number", "Plate"], required: true },
        device: { header: "Device number", aliases: ["Device", "Device ID", "Device no"], required: true },
        site: { header: "Plant", aliases: ["Site"] },
        transporter: { header: "Transporter", aliases: ["Fleet / transporter", "Fleet"] },
        installed: { header: "Installed on", aliases: ["Installation date", "Install date"] },
        permanent: { header: "Permanent? (Yes/No)", aliases: ["Permanent"] },
        // Not saved. Only our own list to mark has this column, so a list with no Yes yet is noticed.
        days: { header: "Days since installation" },
      },
      "The file has no rows.",
      5000,
    );
    // A file with no Permanent answers that is not our own list holds permanent devices only.
    const marked = table.some((r) => r.permanent || r.days);
    const yes = marked ? table.filter((r) => /^(y|yes|true|1|x)$/i.test(r.permanent.trim())) : table;
    if (!yes.length) throw new BadRequestError("No row says Yes under Permanent. Mark the permanent devices, then upload the file again.");
    const rows = yes.map((r) => ({
      vehicleNo: r.vehicle.trim().toUpperCase().slice(0, 40),
      deviceId: r.device.trim().slice(0, 60),
      site: r.site.trim().slice(0, 60),
      transporter: r.transporter.trim().slice(0, 120),
      installedOn: dayOrEmpty(r.installed),
    }));
    const good = rows.filter((r) => fixedKey(r));
    if (!good.length) throw new BadRequestError("No row has a vehicle or a device number.");
    return { ...(await add(db, user, good)), skipped: rows.length - good.length };
  },

  /** Takes a device off the list (its history stays). */
  async takeOff(db: AppDb, user: CurrentUser, id: string) {
    await db.$withTx(async () => {
      const device = await db.ndFixedDevice.findFirst({ where: { id, isActive: true } });
      if (!device) throw new NotFoundError("This device is no longer on the list.");
      await db.ndFixedDevice.update({ where: { id }, data: { isActive: false } });
      // Not permanent after all: it can show again among the vehicles without trips.
      await db.ndInstalled.updateMany({ where: { key: device.key }, data: { decision: null, quietUntil: null } });
      await db.ndDeviceTask.updateMany({
        where: { deviceRefId: id, closedAt: null },
        data: { status: "CLOSED", closedAt: new Date(), closeReason: "TAKEN_OFF", byName: user.fullName },
      });
    });
  },

  async taskAction(db: AppDb, user: CurrentUser, input: NdTaskAction) {
    const task = await db.ndDeviceTask.findFirst({ where: { id: input.id }, include: { device: { select: { key: true } } } });
    if (!task) throw new NotFoundError("This task was not found.");
    if (task.closedAt) throw new BadRequestError("This task is already closed.");
    if (input.action === "fixed" && task.kind !== "REDO") throw new BadRequestError("Only a redo can be marked as fixed.");
    if (input.action === "removed" && task.kind !== "REMOVAL") throw new BadRequestError("Only a removal can be marked as removed.");
    const note = input.note ? { note: input.note } : {};
    await db.$withTx(async () => {
      const removed = input.action === "removed";
      const done = await db.ndDeviceTask.updateMany({
        where: { id: task.id, closedAt: null },
        data: removed
          ? { status: "CLOSED", closedAt: new Date(), closeReason: "REMOVED", byName: user.fullName, ...note }
          : { status: input.action === "start" ? "STARTED" : "FIXED", byName: user.fullName, ...note },
      });
      if (!done.count) throw new BadRequestError("This task was closed a moment ago.");
      if (!removed) return;
      await db.ndFixedDevice.updateMany({ where: { id: task.deviceRefId }, data: { isActive: false } });
      await db.ndInstalled.updateMany({ where: { key: task.device.key }, data: { isActive: false } });
    });
  },

  async saveRules(db: AppDb, user: CurrentUser, input: NdFixedRuleInput) {
    if (!user.companyId) throw new BadRequestError("Sign in to a company first.");
    const known = new Set((await staff(db)).map((u) => u.id));
    const data = {
      ...input,
      redoUserIds: input.redoUserIds.filter((id) => known.has(id)),
      removalUserIds: input.removalUserIds.filter((id) => known.has(id)),
      updatedById: user.id,
    };
    await db.ndFixedRule.upsert({
      where: { companyId: user.companyId },
      create: { companyId: user.companyId, ...data },
      update: data,
    });
  },
};

/** The hourly check of every company with permanent devices (worker). Never runs on the dummy data. */
export async function checkFixedDevices() {
  if (!ndSourceIsLive()) return;
  const rows = await systemDb("hourly ND permanent device check").ndFixedDevice.findMany({
    where: { isActive: true, permanent: true, company: { isActive: true, deletedAt: null } },
    distinct: ["companyId"],
    select: { companyId: true },
  });
  for (const { companyId } of rows) {
    try {
      await check(createDb(tenantContext(companyId, null)), companyId);
    } catch (err) {
      logger.error({ err, companyId }, "nd.fixed.check_failed");
    }
  }
}
