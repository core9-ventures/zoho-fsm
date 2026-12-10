import "server-only";
import { Prisma } from "@prisma/client";
import type {
  CustomerChoice,
  SiteChoice,
  HoldInstallationInput,
  InstallationDetail,
  InstallationInput,
  InstallationListItem,
  InstallationListQuery,
  InstallationStatus,
  VehicleLookup,
} from "./installations.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { paged, toSkipTake, type PagedResult } from "@/lib/pagination";
import { baseType, deleteStoredFile, nameForType, safeFileName, saveFile } from "@/lib/storage";
import { nullIfEmpty } from "@/lib/validation";
import { alreadyUninstalledMessage, compactVehicleNo, isInstallationSlot, kindOf, type InstallationBase } from "./installations.schema";
import { mediaKindOf } from "@/modules/work-orders";
import type { MediaDto } from "@/modules/work-orders/work-orders.schema";

const ENTITY = "INSTALLATION";
/** Extra photos (not before/after proof) one installation can hold. */
const OTHER_PHOTO_LIMIT = 15;

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

const day = (d: Date) => d.toISOString().slice(0, 10);
const num = (d: Prisma.Decimal | null) => (d == null ? null : Number(d));

function mediaOf(a: {
  id: string;
  fileName: string;
  kind: string;
  contentType: string | null;
  slot: string | null;
  createdAt: Date;
  createdById: string | null;
}): MediaDto {
  return {
    id: a.id,
    fileName: a.fileName,
    kind: a.kind as MediaDto["kind"],
    contentType: a.contentType,
    slot: a.slot,
    createdAt: a.createdAt.toISOString(),
    author: null,
    authorId: a.createdById,
  };
}

async function mineOrThrow(db: AppDb, actor: CurrentUser, id: string) {
  const row = await db.installation.findFirst({ where: { id }, select: { id: true, createdById: true, status: true } });
  // A technician sees only the installations they recorded.
  if (!row || (actor.role === "TECHNICIAN" && row.createdById !== actor.id))
    throw new NotFoundError("Installation", id, "INSTALLATION_NOT_FOUND");
  return row;
}

/** The fields of the form that a change from the phone may carry (what `base` describes). */
const MERGE_FIELDS = [
  "customerId",
  "vehicleNo",
  "deviceId",
  "simNo",
  "imei",
  "installDate",
  "location",
  "latitude",
  "longitude",
  "deviceType",
  "kind",
  "hasTempSensor",
  "checklist",
  "notes",
] as const;

type FormValues = Required<InstallationBase>;

const same = (a: unknown, b: unknown) => {
  if (Array.isArray(a) && Array.isArray(b)) return [...a].sort().join("\u0000") === [...b].sort().join("\u0000");
  if (typeof a === "string" && typeof b === "string") return a.trim().toUpperCase() === b.trim().toUpperCase();
  return a === b;
};

/**
 * Three-way merge of a change that was made on the phone while the office may have edited the same record.
 * `base` is what the phone started from, `server` is what the record holds now, `input` is what the technician
 * saved. A field the technician did not touch (input equals base) keeps the server's value, so an office fix made in
 * the meantime survives; a field the technician changed wins. `merged` lists the office changes that were kept.
 */
export function mergeWithServer<T extends FormValues>(server: FormValues, base: InstallationBase, input: T) {
  const out = { ...input } as T;
  const merged: string[] = [];
  for (const f of MERGE_FIELDS) {
    if (base[f] === undefined) continue;
    if (!same(input[f], base[f])) continue; // the technician changed it: theirs wins
    if (same(server[f], base[f])) continue; // nobody else changed it
    (out as Record<string, unknown>)[f] = server[f];
    merged.push(f);
  }
  return { input: out, merged };
}

/** The record's current values in the shape of the form. */
async function currentValues(db: AppDb, id: string): Promise<FormValues> {
  const r = await db.installation.findFirstOrThrow({ where: { id } });
  return {
    customerId: r.customerId ?? "",
    vehicleNo: r.vehicleNo,
    deviceId: r.deviceId,
    simNo: r.simNo ?? "",
    imei: r.imei ?? "",
    installDate: day(r.installDate),
    location: r.location,
    latitude: r.latitude == null ? "" : Number(r.latitude).toFixed(6),
    longitude: r.longitude == null ? "" : Number(r.longitude).toFixed(6),
    deviceType: r.deviceType,
    kind: r.kind,
    hasTempSensor: r.hasTempSensor,
    checklist: r.checklist,
    notes: r.notes ?? "",
  };
}

/** A technician finishes or changes only a record that is still on hold. */
async function heldMineOrThrow(db: AppDb, actor: CurrentUser, id: string) {
  const row = await mineOrThrow(db, actor, id);
  if (row.status !== "ON_HOLD") {
    const message = "This installation is already completed.";
    throw new ConflictError(message, { form: [message] }, "INSTALLATION_ALREADY_COMPLETED");
  }
  return row;
}

async function customerOrThrow(db: AppDb, customerId: string) {
  const customer = await db.customer.findFirst({ where: { id: customerId }, select: { id: true } });
  if (!customer) throw new BadRequestError("Choose a company.", { customerId: ["Choose a company."] });
}

/**
 * The new installation that still holds this Device ID, SIM or IMEI: the latest one, unless the device was uninstalled
 * after it (then it is free to be installed again). Held records count as installed.
 */
async function holderOf(db: AppDb, field: "deviceId" | "simNo" | "imei", value: string, exceptId?: string) {
  const equals = { equals: value.trim(), mode: "insensitive" as const };
  const inst = await db.installation.findFirst({
    where: { kind: "INSTALLATION", [field]: equals, ...(exceptId ? { id: { not: exceptId } } : {}) } as Prisma.InstallationWhereInput,
    orderBy: { createdAt: "desc" },
    select: { vehicleNo: true, deviceId: true, installDate: true, createdAt: true, status: true },
  });
  if (!inst) return null;
  if (inst.status === "COMPLETED") {
    // An uninstallation often has no SIM or IMEI (the technician does not know them then), so it counts when it names
    // the same device as the installation, or the same value.
    const removed = await db.installation.findFirst({
      where: {
        kind: "UNINSTALLATION",
        status: "COMPLETED",
        createdAt: { gt: inst.createdAt },
        OR: [{ deviceId: { equals: inst.deviceId, mode: "insensitive" } }, { [field]: equals }],
      } as Prisma.InstallationWhereInput,
      select: { id: true },
    });
    if (removed) return null;
  }
  return inst;
}

/** A device can be installed once at a time: refuse a Device ID that is still installed on a vehicle. */
async function deviceFreeOrThrow(db: AppDb, deviceId: string, exceptId?: string) {
  if (!deviceId.trim()) return;
  const used = await holderOf(db, "deviceId", deviceId, exceptId);
  if (!used) return;
  const message = `Device ${deviceId.trim()} is already installed on vehicle ${used.vehicleNo} (${day(used.installDate)}).`;
  throw new ConflictError(message, { deviceId: [message] });
}

/** A SIM card goes in one device: refuse a SIM number that is still in use. */
async function simFreeOrThrow(db: AppDb, simNo: string, exceptId?: string) {
  if (!simNo.trim()) return;
  const used = await holderOf(db, "simNo", simNo, exceptId);
  if (!used) return;
  const message = `SIM ${simNo.trim()} is already used on vehicle ${used.vehicleNo || "(no vehicle no.)"} (${day(used.installDate)}).`;
  throw new ConflictError(message, { simNo: [message] });
}

/** An IMEI belongs to one device: refuse an IMEI that is still installed on a vehicle. */
async function imeiFreeOrThrow(db: AppDb, imei: string, exceptId?: string) {
  if (!imei.trim()) return;
  const used = await holderOf(db, "imei", imei, exceptId);
  if (!used) return;
  const message = `IMEI ${imei.trim()} is already installed on vehicle ${used.vehicleNo} (${day(used.installDate)}).`;
  throw new ConflictError(message, { imei: [message] });
}

/** Device ID, SIM number and IMEI must each be unused. */
async function uniqueOrThrow(db: AppDb, input: { deviceId: string; simNo: string; imei?: string; kind?: string }, exceptId?: string) {
  // An uninstallation or a tampering is about a device that is already installed: the Device ID, SIM and IMEI repeat there.
  if (input.kind && input.kind !== "INSTALLATION") return;
  await deviceFreeOrThrow(db, input.deviceId, exceptId);
  await simFreeOrThrow(db, input.simNo, exceptId);
  await imeiFreeOrThrow(db, input.imei ?? "", exceptId);
}

/**
 * Keeps the device stock in step with a finished record: a new installation marks the device USED, an uninstallation
 * puts it back to FREE (a device that is not in stock is left alone).
 */
async function syncDeviceStock(db: AppDb, input: { kind?: string; deviceId: string }, installationId: string) {
  const deviceId = input.deviceId.trim();
  if (!deviceId) return;
  const where = { deviceId: { equals: deviceId, mode: "insensitive" as const } };
  if (kindOf(input.kind) === "INSTALLATION") {
    await db.device.updateMany({ where, data: { status: "USED", installationId } });
  } else if (kindOf(input.kind) === "UNINSTALLATION") {
    await db.device.updateMany({ where, data: { status: "FREE", installationId: null } });
  }
}

/** A deleted record no longer holds its device. */
async function releaseDevices(db: AppDb, installationId: string) {
  await db.device.updateMany({ where: { installationId }, data: { status: "FREE", installationId: null } });
}

/** The finished records of a vehicle in the company (spaces, dashes and case ignored), the latest first. Held ones are left out. */
async function completedOfVehicle(db: AppDb, vehicleNo: string) {
  const wanted = compactVehicleNo(vehicleNo);
  if (!wanted) return [];
  // A cheap pre-filter in the database (the first letters/digits), then the exact comparison.
  const rows = await db.installation.findMany({
    where: { status: "COMPLETED", vehicleNo: { contains: wanted.slice(0, 2), mode: "insensitive" } },
    orderBy: [{ installDate: "desc" }, { createdAt: "desc" }],
    take: 200,
    include: { customer: { select: { name: true } } },
  });
  return rows.filter((r) => compactVehicleNo(r.vehicleNo) === wanted);
}

/**
 * What can follow what, for a technician: a vehicle that is already uninstalled can only be installed again.
 * (An installation or tampering can be followed by an uninstallation or tampering; a vehicle with no record at all may
 * have been fitted before this app, so anything goes.) The office is not held to this: it corrects records.
 */
async function orderOrThrow(db: AppDb, actor: CurrentUser, input: { kind: string; vehicleNo: string }) {
  if (actor.role !== "TECHNICIAN" || kindOf(input.kind) === "INSTALLATION") return;
  const last = (await completedOfVehicle(db, input.vehicleNo))[0];
  if (!last || kindOf(last.kind) !== "UNINSTALLATION") return;
  const message = alreadyUninstalledMessage(last.vehicleNo, day(last.installDate));
  throw new ConflictError(message, { vehicleNo: [message] }, "VEHICLE_UNINSTALLED");
}

function dataOf(input: InstallationInput | HoldInstallationInput) {
  return {
    customerId: input.customerId || null,
    vehicleNo: input.vehicleNo.toUpperCase(),
    deviceId: input.deviceId,
    simNo: nullIfEmpty(input.simNo),
    imei: nullIfEmpty(input.imei),
    installDate: new Date(`${input.installDate}T00:00:00Z`),
    location: input.location,
    latitude: input.latitude === "" ? null : new Prisma.Decimal(Number(input.latitude).toFixed(6)),
    longitude: input.longitude === "" ? null : new Prisma.Decimal(Number(input.longitude).toFixed(6)),
    deviceType: input.deviceType,
    kind: input.kind,
    hasTempSensor: input.hasTempSensor,
    checklist: [...new Set(input.checklist)],
    notes: nullIfEmpty(input.notes),
  };
}

/** The columns for the technician's position (kept as they were when the phone gave none). */
function fillData(fill: { lat: number; lng: number; accuracy: number } | null | undefined) {
  if (!fill) return {};
  return {
    fillLatitude: new Prisma.Decimal(fill.lat.toFixed(6)),
    fillLongitude: new Prisma.Decimal(fill.lng.toFixed(6)),
    fillAccuracy: Math.round(fill.accuracy),
    fillAt: new Date(),
  };
}

type FillPoint = { lat: number; lng: number; accuracy: number | null; at: string };

/**
 * The columns for a new technician position, keeping the one it replaces: the previous position is
 * appended to fillHistory (oldest first), so an installation put on hold and completed again keeps both.
 */
async function fillPatch(
  db: AppDb,
  id: string | undefined,
  fill: { lat: number; lng: number; accuracy: number } | null | undefined,
) {
  const next = fillData(fill);
  if (!fill || !id) return next;
  const old = await db.installation.findFirst({
    where: { id },
    select: { fillLatitude: true, fillLongitude: true, fillAccuracy: true, fillAt: true, fillHistory: true },
  });
  if (!old || old.fillLatitude == null || old.fillLongitude == null) return next;
  const history = Array.isArray(old.fillHistory) ? (old.fillHistory as unknown as FillPoint[]) : [];
  const prev: FillPoint = {
    lat: Number(old.fillLatitude),
    lng: Number(old.fillLongitude),
    accuracy: old.fillAccuracy,
    at: (old.fillAt ?? new Date()).toISOString(),
  };
  return { ...next, fillHistory: [...history, prev] as unknown as Prisma.InputJsonValue };
}

/** A completed installation must carry the place it was filled in, so the office can check the technician was on site. */
function fillRequired(input: InstallationInput) {
  if (input.fill) return;
  const message = "Turn on your location and allow it, so we can record where you are.";
  throw new BadRequestError(message, { form: [message] });
}

/** The filter of the installations list (also used by the Excel export). */
export function installationListWhere(
  actor: CurrentUser,
  q: Pick<InstallationListQuery, "customerId" | "status" | "kind" | "from" | "to" | "search">,
): Prisma.InstallationWhereInput {
  return {
    ...(actor.role === "TECHNICIAN" ? { createdById: actor.id } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.from || q.to
      ? {
          installDate: {
            ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}),
            ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}),
          },
        }
      : {}),
    ...(q.search
      ? {
          OR: [
            { vehicleNo: { contains: q.search, mode: "insensitive" } },
            { deviceId: { contains: q.search, mode: "insensitive" } },
            { location: { contains: q.search, mode: "insensitive" } },
            { customer: { name: { contains: q.search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
}

export const installationsService = {
  async customerOptions(db: AppDb): Promise<CustomerChoice[]> {
    const [customers, addresses] = await Promise.all([
      db.customer.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }),
      db.serviceAddress.findMany({
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          customerId: true,
          label: true,
          addressLine: true,
          city: true,
          latitude: true,
          longitude: true,
        },
        take: 3000,
      }),
    ]);
    const sites = new Map<string, SiteChoice[]>();
    for (const a of addresses) {
      const text = [a.label, a.addressLine, a.city].filter(Boolean).join(", ");
      sites.set(a.customerId, [
        ...(sites.get(a.customerId) ?? []),
        { id: a.id, label: text, lat: num(a.latitude), lng: num(a.longitude) },
      ]);
    }
    return customers.map((c) => ({ ...c, sites: sites.get(c.id) ?? [] }));
  },

  /**
   * Saves a half-finished installation as ON_HOLD: nothing is required. With an id the technician's own held
   * record is updated; without one a new held record is created.
   */
  async hold(
    db: AppDb,
    actor: CurrentUser,
    asked: HoldInstallationInput,
    id?: string,
  ): Promise<{ id: string; merged?: string[] }> {
    const companyId = companyOf(actor);
    let input = asked;
    let merged: string[] = [];
    if (id) {
      await heldMineOrThrow(db, actor, id);
      if (asked.base) ({ input, merged } = mergeWithServer(await currentValues(db, id), asked.base, asked));
    }
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    const data = {
      ...dataOf(input),
      ...(await fillPatch(db, id, input.fill)),
      holdReason: input.holdReason,
      holdBy: null,
      holdAt: null,
    };
    if (id) return { ...(await db.installation.update({ where: { id }, data, select: { id: true } })), merged };
    return db.installation.create({ data: { companyId, ...data, status: "ON_HOLD" }, select: { id: true } });
  },

  /** The technician finishes a held record: everything is checked, then it becomes COMPLETED. */
  async completeHeld(
    db: AppDb,
    actor: CurrentUser,
    id: string,
    asked: InstallationInput,
  ): Promise<{ id: string; merged: string[] }> {
    await heldMineOrThrow(db, actor, id);
    const { input, merged } = asked.base
      ? mergeWithServer(await currentValues(db, id), asked.base, asked)
      : { input: asked, merged: [] as string[] };
    fillRequired(input);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    await orderOrThrow(db, actor, input);
    const saved = await db.installation.update({
      where: { id },
      data: {
        ...dataOf(input),
        ...(await fillPatch(db, id, input.fill)),
        status: "COMPLETED",
        holdReason: null,
        holdBy: null,
        holdAt: null,
      },
      select: { id: true },
    });
    await syncDeviceStock(db, input, id);
    return { ...saved, merged };
  },

  async create(db: AppDb, actor: CurrentUser, input: InstallationInput): Promise<{ id: string }> {
    const companyId = companyOf(actor);
    fillRequired(input);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input);
    await orderOrThrow(db, actor, input);
    const created = await db.installation.create({ data: { companyId, ...dataOf(input), ...fillData(input.fill) }, select: { id: true } });
    await syncDeviceStock(db, input, created.id);
    return created;
  },

  /**
   * The office puts a completed installation back on hold (the technician asked for a fix, for example a wrong
   * photo). It then shows in the technician's On hold section with the reason, and the technician finishes it again.
   */
  async putOnHold(db: AppDb, actor: CurrentUser, id: string, reason: string): Promise<{ id: string }> {
    if (actor.role === "TECHNICIAN") throw new ForbiddenError("Only the office can put an installation on hold.");
    const row = await db.installation.findFirst({ where: { id }, select: { id: true, status: true } });
    if (!row) throw new NotFoundError("Installation", id);
    if (row.status !== "COMPLETED") {
      const message = "This installation is already on hold.";
      throw new ConflictError(message, { form: [message] });
    }
    return db.installation.update({
      where: { id },
      data: { status: "ON_HOLD", holdReason: reason, holdBy: actor.fullName, holdAt: new Date() },
      select: { id: true },
    });
  },

  /** Office staff correct a saved record. */
  async update(db: AppDb, id: string, input: InstallationInput): Promise<{ id: string }> {
    const row = await db.installation.findFirst({ where: { id }, select: { id: true } });
    if (!row) throw new NotFoundError("Installation", id);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    return db.installation.update({ where: { id }, data: dataOf(input), select: { id: true } });
  },

  async list(db: AppDb, actor: CurrentUser, q: InstallationListQuery): Promise<PagedResult<InstallationListItem>> {
    const where = installationListWhere(actor, q);
    const [rows, total] = await Promise.all([
      db.installation.findMany({
        where,
        orderBy: [{ installDate: "desc" }, { createdAt: "desc" }],
        ...toSkipTake(q),
        include: { customer: { select: { name: true } } },
      }),
      db.installation.count({ where }),
    ]);
    const photos = rows.length
      ? await db.attachment.findMany({
          where: { entityType: ENTITY, entityId: { in: rows.map((r) => r.id) } },
          orderBy: { createdAt: "asc" },
          select: { id: true, entityId: true, kind: true },
        })
      : [];
    const byId = new Map<string, typeof photos>();
    for (const p of photos) byId.set(p.entityId, [...(byId.get(p.entityId) ?? []), p]);
    const authors = await db.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))] } },
      select: { id: true, fullName: true },
    });
    const nameOf = new Map(authors.map((a) => [a.id, a.fullName]));
    return paged(
      rows.map((r) => ({
        id: r.id,
        vehicleNo: r.vehicleNo,
        deviceId: r.deviceId,
        customerName: r.customer?.name ?? "",
        deviceType: r.deviceType,
        kind: kindOf(r.kind),
        location: r.location,
        installDate: day(r.installDate),
        createdBy: r.createdById ? (nameOf.get(r.createdById) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
        status: r.status as InstallationStatus,
        holdReason: r.holdReason ?? "",
        holdBy: r.holdBy ?? "",
        fileCount: (byId.get(r.id) ?? []).length,
        thumbs: (byId.get(r.id) ?? [])
          .filter((p) => p.kind === "PHOTO")
          .slice(0, 4)
          .map((p) => p.id),
      })),
      total,
      q,
    );
  },

  /**
   * The latest finished record of a vehicle in the company (an installation is preferred over a removal or tampering),
   * or null. Used to fill an uninstallation or tampering form. Held records are skipped.
   */
  async lookupVehicle(db: AppDb, vehicleNo: string): Promise<VehicleLookup | null> {
    if (compactVehicleNo(vehicleNo).length < 3) return null;
    const same = await completedOfVehicle(db, vehicleNo);
    const r = same.find((x) => kindOf(x.kind) === "INSTALLATION") ?? same[0];
    if (!r) return null;
    return {
      vehicleNo: r.vehicleNo,
      deviceId: r.deviceId,
      customerId: r.customerId,
      customerName: r.customer?.name ?? "",
      deviceType: r.deviceType,
      simNo: r.simNo ?? "",
      imei: r.imei ?? "",
      location: r.location,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      kind: kindOf(r.kind),
      installDate: day(r.installDate),
      latestKind: kindOf(same[0].kind),
      latestDate: day(same[0].installDate),
    };
  },

  async get(db: AppDb, actor: CurrentUser, id: string): Promise<InstallationDetail> {
    await mineOrThrow(db, actor, id);
    const r = await db.installation.findFirstOrThrow({
      where: { id },
      include: { customer: { select: { name: true } } },
    });
    const files = await db.attachment.findMany({
      where: { entityType: ENTITY, entityId: id },
      orderBy: { createdAt: "asc" },
    });
    const author = r.createdById
      ? await db.user.findFirst({ where: { id: r.createdById }, select: { fullName: true } })
      : null;
    return {
      id: r.id,
      customerId: r.customerId,
      vehicleNo: r.vehicleNo,
      deviceId: r.deviceId,
      customerName: r.customer?.name ?? "",
      deviceType: r.deviceType,
      kind: kindOf(r.kind),
      location: r.location,
      installDate: day(r.installDate),
      createdBy: author?.fullName ?? null,
      createdAt: r.createdAt.toISOString(),
      status: r.status as InstallationStatus,
      holdReason: r.holdReason ?? "",
      holdBy: r.holdBy ?? "",
      holdAt: r.holdAt ? r.holdAt.toISOString() : null,
      fillHistory: Array.isArray(r.fillHistory) ? (r.fillHistory as unknown as FillPoint[]) : [],
      simNo: r.simNo,
      imei: r.imei,
      fill:
        r.fillLatitude != null && r.fillLongitude != null
          ? { lat: Number(r.fillLatitude), lng: Number(r.fillLongitude), accuracy: r.fillAccuracy, at: (r.fillAt ?? r.createdAt).toISOString() }
          : null,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      hasTempSensor: r.hasTempSensor,
      checklist: r.checklist,
      notes: r.notes,
      files: files.filter((f) => f.slot !== null || f.kind === "VIDEO").map(mediaOf),
      photos: files.filter((f) => f.slot === null && f.kind === "PHOTO").map(mediaOf),
    };
  },

  /**
   * Adds one photo or video. A labeled photo and the video each hold one file (a new one replaces the old);
   * a photo without a label goes under "Other photos", 15 at most.
   */
  async addFile(db: AppDb, actor: CurrentUser, id: string, file: File, opts: { slot?: string } = {}) {
    const companyId = companyOf(actor);
    await mineOrThrow(db, actor, id);
    const kind = mediaKindOf(baseType(file.type));
    if (!kind) throw new BadRequestError("Use a photo or a video.", { file: ["Use a photo or a video."] });
    const slot = opts.slot || undefined;
    if (slot && !isInstallationSlot(slot))
      throw new BadRequestError("Unknown photo label.", { slot: ["Unknown label."] });
    if (slot && kind !== "PHOTO")
      throw new BadRequestError("A labeled box takes a photo, not a video.", { file: ["Use a photo."] });
    if (!slot && kind === "PHOTO") {
      const have = await db.attachment.count({
        where: { entityType: ENTITY, entityId: id, kind: "PHOTO", slot: null },
      });
      if (have >= OTHER_PHOTO_LIMIT) {
        const message = `This installation already has ${OTHER_PHOTO_LIMIT} other photos.`;
        throw new ConflictError(message, { file: [message] });
      }
    }

    const stored = await saveFile(companyId, file, { compress: true });
    try {
      const created = await db.attachment.create({
        data: {
          companyId,
          entityType: ENTITY,
          entityId: id,
          fileName: nameForType(safeFileName(file.name), stored.contentType),
          storageKey: stored.key,
          thumbKey: stored.thumbKey ?? null,
          contentType: stored.contentType,
          sizeBytes: stored.size,
          kind,
          slot: slot ?? null,
        },
        select: { id: true, fileName: true },
      });
      // Taking a labeled photo (or the video) again replaces the old one.
      if (slot || kind === "VIDEO") {
        await db.attachment.deleteMany({
          where: {
            entityType: ENTITY,
            entityId: id,
            id: { not: created.id },
            ...(slot ? { slot } : { kind: "VIDEO" }),
          },
        });
      }
      return created;
    } catch (e) {
      await deleteStoredFile(stored.key);
      if (stored.thumbKey) await deleteStoredFile(stored.thumbKey);
      throw e;
    }
  },

  async removeFile(db: AppDb, actor: CurrentUser, id: string, attachmentId: string) {
    // A technician can take a photo away only while the record is on hold; the office can always.
    if (actor.role === "TECHNICIAN") await heldMineOrThrow(db, actor, id);
    else await mineOrThrow(db, actor, id);
    const a = await db.attachment.findFirst({ where: { id: attachmentId, entityType: ENTITY, entityId: id } });
    if (!a) throw new NotFoundError("Attachment", attachmentId);
    await db.attachment.delete({ where: { id: attachmentId } });
  },

  /** A technician throws away their own held record ("Clear all" on a held form). */
  async discardHeld(db: AppDb, actor: CurrentUser, id: string) {
    await heldMineOrThrow(db, actor, id);
    await db.installation.delete({ where: { id } });
    await releaseDevices(db, id);
  },

  async remove(db: AppDb, id: string) {
    const row = await db.installation.findFirst({ where: { id }, select: { id: true } });
    if (!row) throw new NotFoundError("Installation", id);
    await db.installation.delete({ where: { id } });
    await releaseDevices(db, id);
  },

  /** Used by the file route: may this user open files of this installation? */
  async canOpen(db: AppDb, actor: CurrentUser, id: string) {
    const row = await db.installation.findFirst({ where: { id }, select: { createdById: true } });
    return !!row && (actor.role !== "TECHNICIAN" || row.createdById === actor.id);
  },
};
