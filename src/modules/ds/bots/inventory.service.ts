import "server-only";
import type { CurrentUser } from "@/lib/ds/auth";
import { clientShortName, CORE9_OWNED, ownDevices, ownDevicesElsewhere } from "@/lib/ds/clients";
import { systemDb, withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError, ConflictError } from "@/lib/ds/errors";
import { canWriteDevices } from "@/lib/ds/permissions";
import { readTable, readUpload } from "@/lib/excel";
import { devicesService } from "@/modules/ds/devices/devices.service";
import { loadFleet } from "@/modules/ds/fleet";
import { readLast, saveLast } from "@/modules/ds/integrations/jobtracker";
import { dayOrEmpty } from "@/modules/nd";
import { healthOf, TOWER_HOURS } from "@/modules/tower";
import { cleanRows, cleanSerial, inUseAt, LIST_KEY, matchSpares, planRow, READY, type KnownDevice, type PlanRow, type SavedList } from "./inventory.rules";

/**
 * The bot of the Inventory screen. It keeps the uploaded list of sold devices until every device on it is settled, and
 * looks at the register again each time: a vehicle that went offline since moves from "ask" to "take off".
 * It prepares the work; a person presses Approve.
 */
export const LOW_SPARES = 5;
export const LONG_REPAIR_DAYS = 30;
const MAX_ROWS = 5000;
const MAX_MATCHES = 20;
const WHY = "Inventory bot: list of sold devices not in use";
const WHY_OWNER = "Inventory bot: owner recorded";

/** Core9's office only: a client cannot change who owns a device. */
export const canUseInventoryBot = (u: CurrentUser) => u.core9 && canWriteDevices(u);

const storeOf = (user: CurrentUser) => `${clientShortName(user.client)} store`;
type Where = Map<string, KnownDevice>;
/** Everything but the extra cameras: the synced devices are called "Fixed", "Portable" and so on. */
const isMain = (t: string | null | undefined) => !/camera/i.test(t ?? "");
/** Vehicles that have a device, or one reserved for them (a vehicle's own list holds only the fitted ones). */
const served = (fleet: Awaited<ReturnType<typeof loadFleet>>) =>
  new Set(fleet.devices.filter((d) => d.vid && isMain(d.type) && (d.stage === "Installed" || d.stage === "Allocated")).map((d) => d.vid));

async function whereNow(user: CurrentUser, db: AppDb, serials: string[]): Promise<Where> {
  const fleet = await loadFleet(user);
  const rows = await systemDb("inventory bot: devices of the list", user.id).device.findMany({
    where: { companyId: user.client.companyId, deviceId: { in: serials }, deletedAt: null },
    select: { deviceId: true, customerId: true, stage: true, vid: true, ownership: true, location: true, assetId: true, status: true },
  });
  const vids = rows.map((d) => fleet.dmap[d.deviceId]?.vid ?? d.vid).filter((v): v is string => !!v);
  const cars = new Map(
    (await db.vehicle.findMany({ where: { code: { in: vids } }, select: { code: true, plate: true, tower: true } })).map((v) => [v.code, v]),
  );
  // A device at another client: that client's name and vehicle, so a person can see where it is.
  const away = rows.filter((d) => d.customerId && d.customerId !== user.client.id);
  const [names, far] = away.length
    ? await Promise.all([
        systemDb("inventory bot: names of the other clients", user.id).customer.findMany({ where: { companyId: user.client.companyId, id: { in: away.map((d) => d.customerId!) } }, select: { id: true, name: true } }),
        systemDb("inventory bot: vehicles of the other clients", user.id).vehicle.findMany({
          where: { companyId: user.client.companyId, deletedAt: null, customerId: { in: away.map((d) => d.customerId!) }, code: { in: away.flatMap((d) => d.vid ?? []) } },
          select: { customerId: true, code: true, plate: true },
        }),
      ])
    : [[], []];
  const nameOf = new Map(names.map((c) => [c.id, c.name]));
  const farPlate = new Map(far.map((v) => [`${v.customerId}|${v.code}`, v.plate]));
  const elsewhere = ownDevicesElsewhere(user.client);
  const out: Where = new Map();
  for (const d of rows) {
    // The derived state: a device can be installed by a visit without a move of its own.
    const now = d.customerId === user.client.id ? (fleet.dmap[d.deviceId] ?? d) : d;
    const car = now.vid ? cars.get(now.vid) : undefined;
    // An old reading says nothing about now: then a person decides.
    const fresh = !!car?.tower?.checkedAt && Date.now() - car.tower.checkedAt.getTime() < TOWER_HOURS * 3_600_000;
    const health = fresh ? healthOf(car.tower) : "WAITING";
    const known: KnownDevice = {
      place: d.customerId === user.client.id ? "client" : d.customerId ? "other" : "stock",
      stage: now.stage ?? null,
      vid: now.vid ?? (d.customerId ? null : d.status === "USED" ? (d.assetId ?? "used") : null),
      plate: car?.plate ?? farPlate.get(`${d.customerId}|${d.vid}`) ?? null,
      client: nameOf.get(d.customerId ?? ""),
      // Its owner is written with the client's name there; here that is the client's own.
      owner: d.customerId && d.customerId !== user.client.id && d.ownership === elsewhere ? ownDevices(user.client) : d.ownership,
      location: now.location ?? null,
      online: health === "WORKING" || health === "SILENT" ? true : health === "OFFLINE" || health === "NOT_FOUND" ? false : null,
    };
    // One number can be there twice (FSM stock and a client): this client's own row counts first.
    const before = out.get(d.deviceId);
    // At two other clients: the one that is on a vehicle, and still has no owner, counts.
    const rank = (k: KnownDevice) => (k.place === "client" ? 4 : 0) + (k.stage === "Installed" ? 2 : 0) + (k.owner !== ownDevices(user.client) ? 1 : 0);
    if (!before || rank(known) > rank(before)) out.set(d.deviceId, known);
  }
  return out;
}

async function openPlan(user: CurrentUser, db: AppDb) {
  const list = await readLast<SavedList>(db, LIST_KEY);
  if (!list?.rows.length) return { list: null, plan: [] as PlanRow[], where: new Map() as Where };
  const where = await whereNow(user, db, list.rows.map((r) => r.serial));
  return { list, where, plan: list.rows.map((r) => planRow(r, where.get(r.serial), ownDevices(user.client), storeOf(user))) };
}

/** Takes settled devices off the list. */
async function settle(user: CurrentUser, db: AppDb, list: SavedList, done: Set<string>) {
  await saveLast(db, user.client, LIST_KEY, { ...list, rows: list.rows.filter((r) => !done.has(r.serial)) });
}

async function setPlace(user: CurrentUser, db: AppDb, serial: string, soldOn: string) {
  await withAuditNote({ action: `Now ${ownDevices(user.client)}, in ${storeOf(user)}`, label: serial, reason: WHY, byName: user.fullName }, async () => {
    const d = await db.device.findFirst({ where: { deviceId: serial }, select: { id: true, stage: true } });
    if (!d) throw new BadRequestError(`${serial} is no longer in the register.`);
    await db.device.update({
      where: { id: d.id },
      data: {
        ownership: ownDevices(user.client),
        location: storeOf(user),
        ...(!d.stage && { stage: "Available" }),
        ...(soldOn && { purchaseDate: new Date(`${soldOn}T00:00:00Z`) }),
      },
    });
  });
}

/** Writes the owner of many devices of this client in one step, with a line in the log for each. */
async function setOwners(user: CurrentUser, db: AppDb, serials: string[], to: string) {
  await db.$withTx(async () => {
    const found = await db.device.findMany({ where: { deviceId: { in: serials }, archived: false }, select: { id: true, deviceId: true, ownership: true } });
    await withAuditNote({ skip: true }, () => db.device.updateMany({ where: { id: { in: found.map((d) => d.id) } }, data: { ownership: to } }));
    await db.auditLog.createMany({
      data: found.map((d) => ({ companyId: user.client.companyId, customerId: user.client.id, entityType: "Device", entityId: d.id, action: `Owner ${d.ownership || "not recorded"} → ${to}`, label: d.deviceId, reason: WHY_OWNER, byName: user.fullName, userId: user.id })),
    });
  });
}

export const inventoryBot = {
  /** Everything the bot has to say on the screen. */
  async state(user: CurrentUser, db: AppDb) {
    const [fleet, open] = await Promise.all([loadFleet(user), openPlan(user, db)]);
    const own = ownDevices(user.client);
    const has = served(fleet);
    const spares = fleet.devices.filter((d) => d.stage === "Available" && isMain(d.type)).map((d) => ({ serial: d.serial, owner: (d.ownership as string) || null }));
    const waiting = Object.values(fleet.vmap)
      .filter((v) => v.fleetStatus === "Pending Installation" && !has.has(v.id))
      .sort((a, b) => a.plate.localeCompare(b.plate));
    const repair = fleet.devices.filter((d) => d.stage === "Awaiting Repair" || d.stage === "Under Repair").map((d) => d.serial);
    const last = await db.deviceMove.groupBy({ by: ["serial"], where: { serial: { in: repair } }, _max: { at: true } });
    const limit = Date.now() - LONG_REPAIR_DAYS * 86_400_000;
    const ownSpares = spares.filter((s) => s.owner === own).length;
    const of = (...steps: string[]) => open.plan.filter((r) => steps.includes(r.step));
    return {
      own,
      store: storeOf(user),
      list: open.list && {
        file: open.list.file,
        at: open.list.at,
        by: open.list.by,
        owner: of("OWNER"),
        ready: of(...READY),
        off: of("OFF"),
        ask: of("ASK"),
        check: of("CHECK"),
        right: of("DONE").length,
      },
      matches: matchSpares(waiting, spares, own)
        .slice(0, MAX_MATCHES)
        .map(({ vehicle, spare }) => ({ vid: vehicle.id, plate: vehicle.plate, serial: spare.serial, own: spare.owner === own })),
      removed: fleet.devices
        .filter((d) => d.stage === "Removed")
        .map((d) => ({ serial: d.serial, place: d.location ?? "", owner: (d.ownership as string) || "" }))
        .sort((a, b) => a.serial.localeCompare(b.serial)),
      /** On a vehicle, and nobody said whose they are. A device of the open list waits for that list. */
      noOwner: fleet.devices
        .filter((d) => d.stage === "Installed" && !d.ownership && !open.where.has(d.serial))
        .map((d) => ({ serial: d.serial, plate: (d.vid && fleet.vmap[d.vid]?.plate) || "" }))
        .sort((a, b) => a.plate.localeCompare(b.plate)),
      waiting: waiting.length,
      ownSpares,
      otherSpares: spares.length - ownSpares,
      low: ownSpares < LOW_SPARES,
      longRepair: last.filter((m) => m._max.at && m._max.at.getTime() < limit).length,
    };
  },

  /** Reads the Excel list and keeps it. Nothing in the register changes yet. */
  async readList(user: CurrentUser, db: AppDb, file: File) {
    const table = await readTable(
      await readUpload(file),
      "Devices",
      {
        serial: { header: "Device number", aliases: ["Device", "Device ID", "Device no", "Serial Number", "Serial", "Serial no"], required: true },
        soldOn: { header: "Sold on", aliases: ["Sold date", "Sale date", "Date"] },
        car: { header: "Vehicle", aliases: ["Vehicle no", "Vehicle number", "Plate"] },
        place: { header: "Device location", aliases: ["Location", "Place"] },
      },
      "The file has no rows.",
      MAX_ROWS,
    );
    const rows = cleanRows(
      table.map((r) => {
        const inUse = inUseAt(r.place);
        const car = r.car.trim().slice(0, 40);
        return { serial: cleanSerial(r.serial), soldOn: dayOrEmpty(r.soldOn), ...(inUse !== undefined && { inUse }), ...(car && { car }) };
      }),
    ).filter((r) => /\d/.test(r.serial));
    if (!rows.length) throw new BadRequestError("No row has a device number.");
    const list: SavedList = { file: file.name.slice(0, 120), at: new Date().toISOString(), by: user.fullName, rows };
    await saveLast(db, user.client, LIST_KEY, list);
    return { devices: rows.length, leftOut: table.length - rows.length };
  },

  /** Approve: registers, takes over or corrects every device that needs no decision. Each one on its own, each in the log. */
  async approve(user: CurrentUser, db: AppDb) {
    const { list, plan } = await openPlan(user, db);
    if (!list) throw new ConflictError("There is no open list.");
    const done = new Set(plan.filter((r) => r.step === "DONE").map((r) => r.serial));
    const failed: string[] = [];
    let n = 0;
    for (const r of plan) {
      if (!READY.includes(r.step)) continue;
      try {
        if (r.step === "ADD")
          await devicesService.create(db, user, {
            serial: r.serial,
            type: "DriveSense Device",
            ownership: ownDevices(user.client),
            stage: "Available",
            location: storeOf(user),
            purchaseDate: r.soldOn,
            reason: WHY,
          } as Parameters<typeof devicesService.create>[2]);
        else {
          if (r.step === "TAKE") {
            const moved = await systemDb("inventory bot: sold from the Core9 stock", user.id).device.updateMany({
              where: { companyId: user.client.companyId, deviceId: r.serial, customerId: null, status: { not: "USED" }, deletedAt: null },
              data: { customerId: user.client.id },
            });
            if (!moved.count) throw new ConflictError("it is in use now");
          }
          await setPlace(user, db, r.serial, r.soldOn);
        }
        done.add(r.serial);
        n++;
      } catch (err) {
        failed.push(`${r.serial}: ${err instanceof Error ? err.message : "failed"}`);
      }
    }
    await settle(user, db, list, done);
    return { done: n, failed };
  },

  /**
   * off: take it off its vehicle and into the client's store. keep: it stays there, only the owner changes. owner: the
   * same for the devices the list has on a vehicle, also those on a vehicle of another client. drop: leave it as it is.
   */
  async decide(user: CurrentUser, db: AppDb, serials: string[], what: "off" | "keep" | "owner" | "drop") {
    const { list, plan, where } = await openPlan(user, db);
    if (!list) throw new ConflictError("There is no open list.");
    const asked = new Set(serials);
    const rows = plan.filter((r) => asked.has(r.serial) && (what === "drop" || (what === "owner" ? r.step === "OWNER" : r.step === "OFF" || r.step === "ASK")));
    if (!rows.length) throw new ConflictError("These devices are already settled.");
    const right = plan.filter((r) => r.step === "DONE").map((r) => r.serial);
    if (what === "owner") {
      const here = rows.filter((r) => where.get(r.serial)?.place === "client").map((r) => r.serial);
      const far = rows.filter((r) => where.get(r.serial)?.place === "other").map((r) => r.serial);
      if (here.length) await setOwners(user, db, here, ownDevices(user.client));
      // At another client only the owner changes: the device and its vehicle stay there.
      if (far.length) {
        const at = { companyId: user.client.companyId, deviceId: { in: far }, stage: "Installed", deletedAt: null, AND: [{ customerId: { not: null } }, { customerId: { not: user.client.id } }] };
        const sys = systemDb("inventory bot: owner of devices in use at another client", user.id);
        await sys.$withTx(async () => {
          const found = await sys.device.findMany({ where: at, select: { id: true, deviceId: true, customerId: true, ownership: true } });
          const to = ownDevicesElsewhere(user.client);
          await withAuditNote({ skip: true }, () => sys.device.updateMany({ where: { id: { in: found.map((d) => d.id) } }, data: { ownership: to } }));
          await sys.auditLog.createMany({
            data: found.map((d) => ({ companyId: user.client.companyId, customerId: d.customerId, entityType: "Device", entityId: d.id, action: `Owner ${d.ownership || "not recorded"} → ${to}`, label: d.deviceId, reason: WHY_OWNER, byName: user.fullName, userId: user.id })),
          });
        });
      }
      await settle(user, db, list, new Set([...rows.map((r) => r.serial), ...right]));
      return { done: rows.length };
    }
    await db.$withTx(async () => {
      for (const r of rows) {
        const d = where.get(r.serial);
        if (what === "keep") await devicesService.setOwnership(db, user, r.serial, ownDevices(user.client), WHY);
        if (what === "off" && d) {
          await devicesService.move(db, user, { serial: r.serial, stage: d.stage, vid: d.vid, location: d.location }, "Available", { reason: WHY, location: storeOf(user), vid: null });
          await setPlace(user, db, r.serial, r.soldOn);
        }
      }
      return null;
    });
    await settle(user, db, list, new Set([...rows.map((r) => r.serial), ...right]));
    return { done: rows.length };
  },

  /** Approve: whose the devices without an owner are. Only those that still have none. */
  async owners(user: CurrentUser, db: AppDb, serials: string[], whose: "client" | "core9") {
    const { noOwner } = await inventoryBot.state(user, db);
    const asked = new Set(serials);
    const rows = noOwner.filter((d) => asked.has(d.serial)).map((d) => d.serial);
    if (!rows.length) throw new ConflictError("These devices already have an owner.");
    await setOwners(user, db, rows, whose === "core9" ? CORE9_OWNED : ownDevices(user.client));
    return { done: rows.length };
  },

  /** A device that came off a vehicle: it works and is a spare, or it goes to repair. */
  async sort(user: CurrentUser, db: AppDb, serials: string[], to: "Available" | "Awaiting Repair") {
    const fleet = await loadFleet(user);
    const rows = [...new Set(serials)].map((s) => fleet.dmap[s]).filter((d) => d?.stage === "Removed");
    if (!rows.length) throw new ConflictError("These devices are already sorted.");
    await db.$withTx(async () => {
      for (const d of rows)
        await devicesService.move(db, user, { serial: d.serial, stage: d.stage ?? null, vid: d.vid ?? null, location: d.location ?? null }, to, { reason: "Inventory bot: removed device sorted" });
      return null;
    });
    return { done: rows.length };
  },

  /** Approve: reserves a spare for a vehicle that waits for a device. */
  async reserve(user: CurrentUser, db: AppDb, serial: string, vid: string) {
    const fleet = await loadFleet(user);
    const d = fleet.dmap[serial];
    const v = fleet.vmap[vid];
    if (!d || d.stage !== "Available") throw new ConflictError("This device is not a spare any more.");
    if (!v || served(fleet).has(vid)) throw new ConflictError("This vehicle has a device now.");
    await devicesService.move(db, user, { serial, stage: d.stage, vid: null, location: d.location ?? null }, "Allocated", { vid, reason: "Inventory bot: spare for a vehicle that waits for a device" });
    return { plate: v.plate };
  },
};
