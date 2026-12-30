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
  InstallationKind,
  InstallationStatus,
  InstallationSummary,
  VehicleLookup,
} from "./installations.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { paged, toSkipTake, type PagedResult } from "@/lib/pagination";
import { baseType, deleteStoredFile, nameForType, safeFileName, saveFile } from "@/lib/storage";
import { isTopAdmin } from "@/lib/roles";
import { nullIfEmpty } from "@/lib/validation";
import {
  alreadyUninstalledMessage,
  compactVehicleNo,
  deviceKey,
  devicesOnVehicle,
  isInstallationSlot,
  isOtherSlot,
  isVideoSlot,
  kindOf,
  takesDeviceOff,
  DEFAULT_DEVICE_BRAND,
  latestOfVehicle,
  type InstallationBase,
  CLIENT_APPROVAL_REQUIRED,
  CITY_REQUIRED,
  CONNECTION_SLOT,
  INSTALLATION_KINDS,
  createInstallationSchema,
  holdReasonWith,
  statusAfterTechnician,
} from "./installations.schema";
import { mediaKindOf } from "@/modules/work-orders";
import type { MediaDto } from "@/modules/work-orders/work-orders.schema";
import { todayIn } from "@/lib/tz";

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

/** Does the office hide the Connection photo of removals? Technicians always see what they took. */
async function hidesConnection(db: AppDb, actor: CurrentUser) {
  if (actor.role === "TECHNICIAN" || !actor.companyId) return false;
  const c = await db.company.findFirst({ where: { id: actor.companyId }, select: { hideRemovalConnectionPhoto: true } });
  return !!c?.hideRemovalConnectionPhoto;
}

async function mineOrThrow(db: AppDb, actor: CurrentUser, id: string) {
  const row = await db.installation.findFirst({
    where: { id },
    select: { id: true, createdById: true, status: true, holdBy: true, holdReason: true },
  });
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
  "deviceBrand",
  "kind",
  "hasTempSensor",
  "checklist",
  "notes",
  "clientApprovedBy",
  "city",
] as const;

/** The form values; the device type is optional because an older phone app does not send it. */
type FormValues = Required<Omit<InstallationBase, "deviceBrand" | "clientApprovedBy" | "city">> & {
  deviceBrand?: string;
  clientApprovedBy?: string;
  city?: string;
};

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
    deviceBrand: r.deviceBrand,
    kind: r.kind,
    hasTempSensor: r.hasTempSensor,
    checklist: r.checklist,
    notes: r.notes ?? "",
    clientApprovedBy: r.clientApprovedBy ?? "",
    city: r.city ?? "",
  };
}

/** A technician finishes or changes only a record that is still on hold. */
async function heldMineOrThrow(db: AppDb, actor: CurrentUser, id: string) {
  const row = await mineOrThrow(db, actor, id);
  if (row.status !== "ON_HOLD") {
    const message =
      row.status === "IN_APPROVAL"
        ? "You completed this record. It is waiting for the office to approve it."
        : "This installation is already completed.";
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
    select: { id: true, vehicleNo: true, deviceId: true, installDate: true, createdAt: true, createdById: true, status: true },
  });
  if (!inst) return null;
  if (inst.status === "COMPLETED") {
    // An uninstallation often has no SIM or IMEI (the technician does not know them then), so it counts when it names
    // the same device as the installation, or the same value.
    const removed = await db.installation.findFirst({
      where: {
        kind: { in: ["UNINSTALLATION", "REMOVAL"] },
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

/** Vehicle numbers compared the way people write them: "jv 4244", "JV-4244" and "JV4244" are the same vehicle. */
const sameVehicle = (a: string, b: string) => compactVehicleNo(a) !== "" && compactVehicleNo(a) === compactVehicleNo(b);

const CLASH_NAMES = { deviceId: "Device", simNo: "SIM", imei: "IMEI" } as const;

/**
 * Refuses a Device ID, SIM or IMEI that another record still holds, and says who recorded that record. Two kinds:
 * - ALREADY_RECORDED: the other record is for the same vehicle, so this one is a second copy of the same job (two
 *   technicians, or one technician twice, saved it offline). The phone drops its copy and tells the technician.
 * - ALREADY_IN_USE: the other record is another vehicle. One of the two is wrong, so a person must check.
 */
async function freeOrThrow(
  db: AppDb,
  field: keyof typeof CLASH_NAMES,
  value: string,
  input: { vehicleNo?: string },
  exceptId?: string,
) {
  if (!value.trim()) return;
  const used = await holderOf(db, field, value, exceptId);
  if (!used) return;
  const by = used.createdById
    ? ((await db.user.findFirst({ where: { id: used.createdById }, select: { fullName: true } }))?.fullName ?? null)
    : null;
  const what = `${CLASH_NAMES[field]} ${value.trim()}`;
  const vehicle = used.vehicleNo || "(no vehicle no.)";
  const who = by ? ` by ${by}` : "";
  const same = sameVehicle(used.vehicleNo, input.vehicleNo ?? "");
  const message = same
    ? `${vehicle} with ${what} was already recorded${who} (${day(used.installDate)}).`
    : field === "simNo"
      ? `${what} is already used on vehicle ${vehicle} (${day(used.installDate)})${by ? `, recorded${who}` : ""}.`
      : `${what} is already installed on vehicle ${vehicle} (${day(used.installDate)})${by ? `, recorded${who}` : ""}.`;
  throw new ConflictError(message, { [field]: [message] }, same ? "ALREADY_RECORDED" : "ALREADY_IN_USE", {
    field,
    value: value.trim(),
    existingId: used.id,
    vehicleNo: used.vehicleNo,
    by,
    installDate: day(used.installDate),
    recordedAt: used.createdAt.toISOString(),
  });
}

/** A device the office marked faulty is not installed again until the office puts it back in stock. */
async function deviceNotFaultyOrThrow(db: AppDb, deviceId: string, exceptId?: string) {
  if (!deviceId.trim()) return;
  const faulty = await db.device.findFirst({
    where: { deviceId: { equals: deviceId.trim(), mode: "insensitive" }, status: "FAULTY" },
    select: { installationId: true },
  });
  // The record that already holds this (now faulty) device can still be corrected.
  if (!faulty || (exceptId && faulty.installationId === exceptId)) return;
  const message = `Device ${deviceId.trim()} is marked faulty. Choose another device.`;
  throw new ConflictError(message, { deviceId: [message] });
}

/** Device ID, SIM number and IMEI must each be unused. */
async function uniqueOrThrow(
  db: AppDb,
  input: { vehicleNo?: string; deviceId: string; simNo: string; imei?: string; kind?: string },
  exceptId?: string,
) {
  // An uninstallation or a tampering is about a device that is already installed: the Device ID, SIM and IMEI repeat there.
  if (input.kind && input.kind !== "INSTALLATION") return;
  await freeOrThrow(db, "deviceId", input.deviceId, input, exceptId);
  await deviceNotFaultyOrThrow(db, input.deviceId, exceptId);
  await freeOrThrow(db, "simNo", input.simNo, input, exceptId);
  await freeOrThrow(db, "imei", input.imei ?? "", input, exceptId);
}

/** The latest finished installation or uninstallation of a Device ID (the work date decides, then when it was saved). */
async function latestOfDevice(db: AppDb, deviceId: string) {
  return db.installation.findFirst({
    where: {
      status: "COMPLETED",
      kind: { in: ["INSTALLATION", "UNINSTALLATION", "REMOVAL"] },
      deviceId: { equals: deviceId.trim(), mode: "insensitive" },
    },
    orderBy: [{ installDate: "desc" }, { createdAt: "desc" }],
  });
}

/** The vehicle asset of a record's customer, matched by the vehicle number (spaces, dashes and case ignored). */
async function assetOfVehicle(db: AppDb, customerId: string | null, vehicleNo: string) {
  const wanted = compactVehicleNo(vehicleNo);
  if (!customerId || !wanted) return null;
  const owned = await db.asset.findMany({
    where: { customerId, name: { contains: wanted.slice(0, 2), mode: "insensitive" } },
    select: { id: true, name: true, category: true, installDate: true, status: true, imei: true },
  });
  return owned.find((a) => compactVehicleNo(a.name) === wanted) ?? null;
}

/**
 * Keeps the Device list in step with the device's latest record: installed (USED) and linked to its installation and
 * vehicle, or straight back in stock (FREE, no vehicle). A device the office marked FAULTY stays faulty. A device that
 * was never in stock gets a row, so the Assets page lists every device that was ever fitted.
 */
async function syncDevice(db: AppDb, companyId: string, deviceId: string) {
  if (!deviceId.trim()) return;
  const latest = await latestOfDevice(db, deviceId);
  if (!latest) return;
  const where = { deviceId: { equals: deviceId.trim(), mode: "insensitive" as const } };
  const rows = await db.device.findMany({ where, select: { id: true, status: true } });
  if (kindOf(latest.kind) === "INSTALLATION") {
    const asset = await assetOfVehicle(db, latest.customerId, latest.vehicleNo);
    const link = { installationId: latest.id, assetId: asset?.id ?? null };
    if (rows.length) {
      await db.device.updateMany({ where, data: { status: "USED", ...link } });
    } else {
      await db.device.create({
        data: {
          companyId,
          deviceId: latest.deviceId.trim(),
          simNo: latest.simNo ?? "",
          deviceType: latest.deviceType,
          imei: latest.imei ?? "",
          status: "USED",
          ...link,
        },
      });
    }
    return;
  }
  // Uninstalled: back in stock, unless the office marked it faulty.
  const clear = { installationId: null, assetId: null };
  if (rows.length) {
    await db.device.updateMany({ where: { ...where, status: { not: "FAULTY" } }, data: { status: "FREE", ...clear } });
    await db.device.updateMany({ where: { ...where, status: "FAULTY" }, data: clear });
    return;
  }
  // The device came back without ever being in the stock list: take its values from its installation.
  const fitted = await db.installation.findFirst({
    where: { status: "COMPLETED", kind: "INSTALLATION", deviceId: { equals: deviceId.trim(), mode: "insensitive" } },
    orderBy: [{ installDate: "desc" }, { createdAt: "desc" }],
  });
  const from = fitted ?? latest;
  await db.device.create({
    data: {
      companyId,
      deviceId: latest.deviceId.trim(),
      simNo: from.simNo ?? "",
      deviceType: from.deviceType,
      imei: from.imei ?? "",
      status: "FREE",
    },
  });
}

/**
 * Keeps the Assets list in step with a finished record, so the vehicles with a device fitted show there. A new
 * installation adds the vehicle as an asset of its customer; its status then follows its devices: Active while at least
 * one device is installed on it, Retired when the last one is uninstalled. The vehicle is matched by its number
 * (spaces, dashes and case ignored) among the customer's assets; what the office typed into an existing asset (name,
 * category, brand, model, install date) is never overwritten, and an asset In repair stays so while it has devices.
 * A record without a customer is skipped, because an asset always belongs to one.
 */
async function syncVehicleAsset(
  db: AppDb,
  companyId: string,
  rec: { kind?: string; customerId?: string | null; vehicleNo: string; deviceType: string; installDate: Date; imei?: string | null },
) {
  const kind = kindOf(rec.kind);
  if (!rec.customerId || kind === "TAMPERING" || !compactVehicleNo(rec.vehicleNo)) return;
  const have = await assetOfVehicle(db, rec.customerId, rec.vehicleNo);
  // The vehicle takes the IMEI of its first device (an IMEI belongs to one asset, so one already used is left out).
  const imei = kind === "INSTALLATION" && rec.imei && (await db.asset.findFirst({ where: { imei: rec.imei }, select: { id: true } })) === null ? rec.imei : null;
  if (!have) {
    if (kind !== "INSTALLATION") return;
    await db.asset.create({
      data: {
        companyId,
        customerId: rec.customerId,
        name: rec.vehicleNo.toUpperCase(),
        category: nullIfEmpty(rec.deviceType),
        imei,
        installDate: rec.installDate,
        status: "ACTIVE",
      },
    });
    return;
  }
  const remaining = devicesOnVehicle(await completedOfVehicle(db, rec.vehicleNo)).length;
  const data: Prisma.AssetUncheckedUpdateInput = {};
  if (remaining > 0) {
    if (have.status === "RETIRED") data.status = "ACTIVE";
    if (!have.category) data.category = nullIfEmpty(rec.deviceType);
    if (!have.imei && imei) data.imei = imei;
    if (!have.installDate) data.installDate = rec.installDate;
  } else if (have.status !== "RETIRED") {
    data.status = "RETIRED";
  }
  if (Object.keys(data).length > 0) await db.asset.update({ where: { id: have.id }, data });
}

/** A deleted record no longer holds its device: it goes back in stock (a faulty one stays faulty). */
async function releaseDevices(db: AppDb, installationId: string) {
  await db.device.updateMany({ where: { installationId, status: { not: "FAULTY" } }, data: { status: "FREE", installationId: null, assetId: null } });
  await db.device.updateMany({ where: { installationId, status: "FAULTY" }, data: { installationId: null, assetId: null } });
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
 * What can follow what, for a technician: nothing but a new installation can follow an uninstallation. A vehicle can
 * carry several devices, so it is the device that counts: a device that was uninstalled from the vehicle cannot be
 * uninstalled or tampered with again, and once the last device is gone the vehicle accepts only a new installation. A
 * device with no record on the vehicle at all may have been fitted before this app, so it is accepted while the vehicle
 * still has a device. The office is not held to this: it corrects records.
 */
async function orderOrThrow(db: AppDb, actor: CurrentUser, input: { kind: string; vehicleNo: string; deviceId: string }) {
  if (actor.role !== "TECHNICIAN" || kindOf(input.kind) === "INSTALLATION") return;
  const same = await completedOfVehicle(db, input.vehicleNo);
  const state = latestOfVehicle(same);
  const key = deviceKey(input.deviceId);
  const last = same.find((r) => deviceKey(r.deviceId) === key);
  const vehicleEmpty = !!state && takesDeviceOff(state.kind);
  const deviceGone = !!last && takesDeviceOff(last.kind);
  if (!vehicleEmpty && !deviceGone) return;
  const from = vehicleEmpty ? state! : last!;
  const message = alreadyUninstalledMessage(from.vehicleNo, day(from.installDate), vehicleEmpty ? undefined : from.deviceId.trim());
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
    deviceBrand: input.deviceBrand?.trim() || DEFAULT_DEVICE_BRAND,
    kind: input.kind,
    hasTempSensor: input.hasTempSensor,
    checklist: [...new Set(input.checklist)],
    notes: nullIfEmpty(input.notes),
    clientApprovedBy: nullIfEmpty(input.clientApprovedBy ?? ""),
    city: nullIfEmpty(input.city ?? ""),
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

/** A technician completes a record only with the name of the client's person who approved the work. */
function approvalRequired(input: InstallationInput) {
  if (!(input.clientApprovedBy ?? "").trim())
    throw new BadRequestError(CLIENT_APPROVAL_REQUIRED, { clientApprovedBy: [CLIENT_APPROVAL_REQUIRED] });
  if (!(input.city ?? "").trim()) throw new BadRequestError(CITY_REQUIRED, { city: [CITY_REQUIRED] });
}

/** The filter of the installations list (also used by the Excel export). */
export function installationListWhere(
  actor: CurrentUser,
  q: Pick<InstallationListQuery, "customerId" | "status" | "kind" | "city" | "from" | "to" | "search">,
): Prisma.InstallationWhereInput {
  return {
    ...(actor.role === "TECHNICIAN" ? { createdById: actor.id } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    // For the technician a record they completed is done, also while the office still has to approve it.
    ...(q.status
      ? { status: actor.role === "TECHNICIAN" && q.status === "COMPLETED" ? { in: ["COMPLETED", "IN_APPROVAL"] } : q.status }
      : {}),
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.city ? { city: { equals: q.city, mode: "insensitive" } } : {}),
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
    let office: { holdBy: string | null; holdReason: string | null } | null = null;
    if (id) {
      const row = await heldMineOrThrow(db, actor, id);
      // The office put it on hold: that stays on the record, so completing it still asks for the office's approval.
      if (row.holdBy) office = row;
      if (asked.base) ({ input, merged } = mergeWithServer(await currentValues(db, id), asked.base, asked));
    }
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    const data = {
      ...dataOf(input),
      ...(await fillPatch(db, id, input.fill)),
      ...(office
        ? { holdReason: holdReasonWith(office.holdReason, input.holdReason) }
        : { holdReason: input.holdReason, holdBy: null, holdAt: null }),
    };
    if (id) return { ...(await db.installation.update({ where: { id }, data, select: { id: true } })), merged };
    return db.installation.create({ data: { companyId, ...data, status: "ON_HOLD" }, select: { id: true } });
  },

  /**
   * The technician finishes a held record: everything is checked, then it becomes COMPLETED. One that the office had put
   * on hold becomes IN_APPROVAL instead and keeps the office's reason, so the office can check exactly that.
   */
  async completeHeld(
    db: AppDb,
    actor: CurrentUser,
    id: string,
    asked: InstallationInput,
  ): Promise<{ id: string; merged: string[] }> {
    const held = await heldMineOrThrow(db, actor, id);
    const status = statusAfterTechnician(held.holdBy);
    const { input, merged } = asked.base
      ? mergeWithServer(await currentValues(db, id), asked.base, asked)
      : { input: asked, merged: [] as string[] };
    fillRequired(input);
    approvalRequired(input);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    await orderOrThrow(db, actor, input);
    const saved = await db.installation.update({
      where: { id },
      data: {
        ...dataOf(input),
        ...(await fillPatch(db, id, input.fill)),
        status,
        ...(status === "COMPLETED" && { holdReason: null, holdBy: null, holdAt: null }),
      },
      select: { id: true },
    });
    // The vehicle and the device stock change when the office approves (completeByOffice).
    if (status === "IN_APPROVAL") return { ...saved, merged };
    await syncVehicleAsset(db, companyOf(actor), { ...input, ...dataOf(input) });
    await syncDevice(db, companyOf(actor), input.deviceId);
    return { ...saved, merged };
  },

  async create(db: AppDb, actor: CurrentUser, input: InstallationInput): Promise<{ id: string }> {
    const companyId = companyOf(actor);
    fillRequired(input);
    approvalRequired(input);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input);
    await orderOrThrow(db, actor, input);
    const created = await db.installation.create({ data: { companyId, ...dataOf(input), ...fillData(input.fill) }, select: { id: true } });
    await syncVehicleAsset(db, companyId, { ...input, ...dataOf(input) });
    await syncDevice(db, companyId, input.deviceId);
    return created;
  },

  /**
   * The office puts a completed installation back on hold (the technician asked for a fix, for example a wrong
   * photo). It then shows in the technician's On hold section with the reason, and the technician finishes it again;
   * then it waits for approval, and the office approves it or sends it back with this same step.
   */
  async putOnHold(db: AppDb, actor: CurrentUser, id: string, reason: string): Promise<{ id: string }> {
    if (actor.role === "TECHNICIAN") throw new ForbiddenError("Only the office can put an installation on hold.");
    const row = await db.installation.findFirst({ where: { id }, select: { id: true, status: true } });
    if (!row) throw new NotFoundError("Installation", id);
    if (row.status === "IN_APPROVAL" && !isTopAdmin(actor)) throw new ForbiddenError("Only an admin can send this record back.");
    if (row.status === "ON_HOLD") {
      const message = "This installation is already on hold.";
      throw new ConflictError(message, { form: [message] });
    }
    return db.installation.update({
      where: { id },
      data: { status: "ON_HOLD", holdReason: reason, holdBy: actor.fullName, holdAt: new Date() },
      select: { id: true },
    });
  },

  /**
   * The office approves a record the technician completed again, or completes one that is on hold (for example the technician left it, or the office fixed what was
   * wrong). It uses what is saved on the record, so the office corrects the fields first; the same fields are required
   * as on the form (the technician's GPS fill-in is not, since the office is not on site).
   */
  async completeByOffice(db: AppDb, actor: CurrentUser, id: string): Promise<{ id: string }> {
    if (actor.role === "TECHNICIAN") throw new ForbiddenError("Only the office can complete a record here.");
    const row = await db.installation.findFirst({ where: { id }, select: { id: true, companyId: true, status: true, holdBy: true } });
    if (!row) throw new NotFoundError("Installation", id);
    // Put on hold by the office: closing it is the approval, also before the technician completed it again.
    if (row.holdBy && !isTopAdmin(actor)) throw new ForbiddenError("Only an admin can approve this record.");
    if (row.status === "COMPLETED") {
      const message = "This installation is already completed.";
      throw new ConflictError(message, { form: [message] }, "INSTALLATION_ALREADY_COMPLETED");
    }
    const parsed = createInstallationSchema.safeParse(await currentValues(db, id));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const message = `Fix the record first: ${issue?.message ?? "a required field is empty"}`;
      throw new BadRequestError(message, { form: [message] });
    }
    const input = parsed.data;
    approvalRequired(input);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    const saved = await db.installation.update({
      where: { id },
      data: { status: "COMPLETED", holdReason: null, holdBy: null, holdAt: null },
      select: { id: true },
    });
    await syncVehicleAsset(db, row.companyId, { ...input, ...dataOf(input) });
    await syncDevice(db, row.companyId, input.deviceId);
    return saved;
  },

  /** Office staff correct a saved record. */
  async update(db: AppDb, id: string, input: InstallationInput): Promise<{ id: string }> {
    const row = await db.installation.findFirst({ where: { id }, select: { id: true, companyId: true, status: true, deviceId: true } });
    if (!row) throw new NotFoundError("Installation", id);
    if (input.customerId) await customerOrThrow(db, input.customerId);
    await uniqueOrThrow(db, input, id);
    const saved = await db.installation.update({ where: { id }, data: dataOf(input), select: { id: true } });
    if (row.status === "COMPLETED") {
      await syncVehicleAsset(db, row.companyId, { ...input, ...dataOf(input) });
      await syncDevice(db, row.companyId, input.deviceId);
      // The Device ID was corrected: the device it used to name is no longer on this record.
      if (deviceKey(row.deviceId) !== deviceKey(input.deviceId)) await syncDevice(db, row.companyId, row.deviceId);
    }
    return saved;
  },

  /**
   * The counter cards above the list. They follow the search, company and date filters but not the open tab, so
   * every type shows its count; "All records" and the two status cards ignore the status filter, and "This month" ignores the date filter.
   */
  async summary(db: AppDb, actor: CurrentUser, q: InstallationListQuery): Promise<InstallationSummary> {
    const base = installationListWhere(actor, { ...q, kind: undefined });
    const noStatus = installationListWhere(actor, { ...q, kind: undefined, status: undefined });
    const company = await db.company.findFirst({ select: { timeZone: true } });
    const today = todayIn(company?.timeZone || "UTC");
    const monthStart = new Date(`${today.slice(0, 8)}01T00:00:00Z`);
    const [total, byKind, onHold, inApproval, thisMonth] = await Promise.all([
      db.installation.count({ where: noStatus }),
      db.installation.groupBy({ by: ["kind"], where: base, _count: { _all: true } }),
      db.installation.count({ where: { ...noStatus, status: "ON_HOLD" } }),
      db.installation.count({ where: { ...noStatus, status: "IN_APPROVAL" } }),
      db.installation.count({
        where: { ...installationListWhere(actor, { ...q, kind: undefined, from: undefined, to: undefined }), installDate: { gte: monthStart } },
      }),
    ]);
    const kinds = Object.fromEntries(INSTALLATION_KINDS.map((k) => [k, 0])) as Record<InstallationKind, number>;
    for (const row of byKind) kinds[row.kind as InstallationKind] = row._count._all;
    return { total, kinds, onHold, inApproval, thisMonth, monthStart: `${today.slice(0, 8)}01` };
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
          select: { id: true, entityId: true, kind: true, slot: true },
        })
      : [];
    const byId = new Map<string, typeof photos>();
    const removals = (await hidesConnection(db, actor))
      ? new Set(rows.filter((r) => kindOf(r.kind) === "REMOVAL").map((r) => r.id))
      : new Set<string>();
    for (const p of photos)
      if (!(p.slot === CONNECTION_SLOT && removals.has(p.entityId))) byId.set(p.entityId, [...(byId.get(p.entityId) ?? []), p]);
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
        deviceBrand: r.deviceBrand,
        kind: kindOf(r.kind),
        location: r.location,
        city: r.city,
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
    const latest = latestOfVehicle(same);
    if (!r || !latest) return null;
    return {
      vehicleNo: r.vehicleNo,
      deviceId: r.deviceId,
      customerId: r.customerId,
      customerName: r.customer?.name ?? "",
      deviceType: r.deviceType,
      deviceBrand: r.deviceBrand,
      simNo: r.simNo ?? "",
      imei: r.imei ?? "",
      location: r.location,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      kind: kindOf(r.kind),
      installDate: day(r.installDate),
      latestKind: kindOf(latest.kind),
      latestDate: day(latest.installDate),
    };
  },

  async get(db: AppDb, actor: CurrentUser, id: string): Promise<InstallationDetail> {
    await mineOrThrow(db, actor, id);
    const r = await db.installation.findFirstOrThrow({
      where: { id },
      include: { customer: { select: { name: true } } },
    });
    const hideConnectionPhoto = kindOf(r.kind) === "REMOVAL" && (await hidesConnection(db, actor));
    const files = (
      await db.attachment.findMany({
        where: { entityType: ENTITY, entityId: id },
        orderBy: { createdAt: "asc" },
      })
    ).filter((f) => !(hideConnectionPhoto && f.slot === CONNECTION_SLOT));
    const author = r.createdById
      ? await db.user.findFirst({ where: { id: r.createdById }, select: { fullName: true } })
      : null;
    return {
      id: r.id,
      hideConnectionPhoto,
      customerId: r.customerId,
      vehicleNo: r.vehicleNo,
      deviceId: r.deviceId,
      customerName: r.customer?.name ?? "",
      deviceType: r.deviceType,
      deviceBrand: r.deviceBrand,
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
      clientApprovedBy: r.clientApprovedBy,
      city: r.city,
      files: files.filter((f) => (f.slot !== null && !isOtherSlot(f.slot)) || f.kind === "VIDEO").map(mediaOf),
      photos: files.filter((f) => (f.slot === null || isOtherSlot(f.slot)) && f.kind === "PHOTO").map(mediaOf),
    };
  },

  /**
   * Adds one photo or video. A labeled photo and the video each hold one file (a new one replaces the old);
   * "Other photos" (the before or the after marker, or no slot at all) hold many, 15 at most for each.
   */
  async addFile(db: AppDb, actor: CurrentUser, id: string, file: File, opts: { slot?: string } = {}) {
    const companyId = companyOf(actor);
    await mineOrThrow(db, actor, id);
    const kind = mediaKindOf(baseType(file.type));
    if (!kind) throw new BadRequestError("Use a photo or a video.", { file: ["Use a photo or a video."] });
    const slot = opts.slot || undefined;
    const other = isOtherSlot(slot);
    const videoSlot = isVideoSlot(slot);
    if (slot && !other && !videoSlot && !isInstallationSlot(slot))
      throw new BadRequestError("Unknown photo label.", { slot: ["Unknown label."] });
    if (slot && !videoSlot && kind !== "PHOTO")
      throw new BadRequestError("A labeled box takes a photo, not a video.", { file: ["Use a photo."] });
    if (videoSlot && kind !== "VIDEO")
      throw new BadRequestError("The video box takes a video, not a photo.", { file: ["Use a video."] });
    if ((!slot || other) && kind === "PHOTO") {
      const have = await db.attachment.count({
        where: { entityType: ENTITY, entityId: id, kind: "PHOTO", slot: slot ?? null },
      });
      if (have >= OTHER_PHOTO_LIMIT) {
        const message = `This part of the installation already has ${OTHER_PHOTO_LIMIT} other photos.`;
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
      // Taking a labeled photo (or a part's video) again replaces the old one.
      if ((slot && !other) || kind === "VIDEO") {
        await db.attachment.deleteMany({
          where: {
            entityType: ENTITY,
            entityId: id,
            id: { not: created.id },
            ...(kind === "VIDEO" ? { kind: "VIDEO", slot: slot ?? null } : { slot }),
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
    const held = await heldMineOrThrow(db, actor, id);
    // Deleting it would get around the office's check.
    if (held.holdBy) throw new ForbiddenError(`${held.holdBy} put this record on hold, so it cannot be deleted. Fix it and complete it.`);
    await db.installation.delete({ where: { id } });
    await releaseDevices(db, id);
  },

  async remove(db: AppDb, id: string) {
    const row = await db.installation.findFirst({
      where: { id },
      select: { id: true, companyId: true, status: true, kind: true, customerId: true, vehicleNo: true, deviceId: true, deviceType: true, installDate: true },
    });
    if (!row) throw new NotFoundError("Installation", id);
    await db.installation.delete({ where: { id } });
    await releaseDevices(db, id);
    if (row.status === "COMPLETED") {
      // An earlier record of the device may still hold it; the vehicle may have no device left.
      await syncDevice(db, row.companyId, row.deviceId);
      await syncVehicleAsset(db, row.companyId, { ...row, kind: "UNINSTALLATION" });
    }
  },

  /** Used by the file route: may this user open files of this installation? */
  async canOpen(db: AppDb, actor: CurrentUser, id: string) {
    const row = await db.installation.findFirst({ where: { id }, select: { createdById: true } });
    return !!row && (actor.role !== "TECHNICIAN" || row.createdById === actor.id);
  },
};
