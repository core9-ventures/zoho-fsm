import "server-only";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { dbFor as dsDbFor, type CurrentUser as DsUser } from "@/lib/ds/auth";
import { isCore9Email } from "@/lib/ds/client-access";
import { env } from "@/lib/ds/env";
import { canWriteRecords } from "@/lib/ds/permissions";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { alertPosition, distanceKm, mapLink } from "@/lib/geo";
import { formatIn, todayIn } from "@/lib/tz";
import { loadFleet } from "@/modules/ds/fleet";
import { inScope } from "@/modules/ds/fleet/derive";
import { recordsService } from "@/modules/ds/records/records.service";
import { vehicleKey } from "@/modules/nd/nd.source";
import { schedulingService } from "@/modules/scheduling";
import { towerScope, towerService } from "@/modules/tower";
import { workOrdersService } from "@/modules/work-orders";
import { NEARBY_KM, NEARBY_LABEL, type AssignNearbyInput, type NearbyKind, type NearbyVehicle } from "./field.schema";

const DAY = 86_400_000;
/** An older position says little about where the vehicle is now. */
const POSITION_DAYS = 30;
const SHOW = 40;
const VISIT_MIN = 60;

type Point = { lat: number; lng: number };
type Need = { kind: NearbyKind; why: string[] };

const companyOf = (user: CurrentUser) => {
  if (!user.companyId) throw new ForbiddenError("This page needs a company account.");
  return user.companyId;
};

/** The person working in one client, with no fleet box: what the visits side needs. */
export const inClient = (ds: DsUser, customerId: string): DsUser | null => {
  const client = ds.clients.find((c) => c.id === customerId);
  return client ? { ...ds, client, readOnly: false, viewFleets: [] } : null;
};

/** Where each vehicle was at its newest alert (the hourly reading stores them). */
export async function lastPositions(db: AppDb, companyId: string) {
  const rows = await db.$rawInContext(
    (tx) => tx.$queryRaw<{ vehicleId: string; at: Date; location: string }[]>`
      SELECT DISTINCT ON ("vehicleId") "vehicleId", "at", "location"
      FROM "TowerAlert"
      WHERE "companyId" = ${companyId} AND "at" >= ${new Date(Date.now() - POSITION_DAYS * DAY)}
        AND "location" ~ '^\\s*-?[0-9.]+\\s*,\\s*-?[0-9.]+\\s*$'
      ORDER BY "vehicleId", "at" DESC`,
  );
  return new Map(
    rows.flatMap((r) => {
      const p = alertPosition(r.location);
      return p ? [[r.vehicleId, { ...p, at: r.at }] as const] : [];
    }),
  );
}

/** Says for a plate of a client if someone is already sent there: an open work order that names it, or an open visit. */
export async function plannedWork(db: AppDb, user: CurrentUser, customerIds: string[]) {
  const companyId = companyOf(user);
  const [orders, open] = await Promise.all([
    db.workOrder.findMany({
      where: { customerId: { in: customerIds }, status: { notIn: ["COMPLETED", "CLOSED", "CANCELLED"] } },
      select: { customerId: true, title: true },
    }),
    // This table belongs to the DriveSense side, so the company is named here.
    db.serviceRecord.findMany({
      where: { companyId, customerId: { in: customerIds }, deletedAt: null, archived: false, submittedAt: null, status: { in: ["Scheduled", "In progress"] } },
      select: { customerId: true, plate: true },
    }),
  ]);
  const planned = new Set(open.map((r) => `${r.customerId}:${vehicleKey(r.plate ?? "")}`));
  const titles = new Map<string, string[]>();
  for (const o of orders) titles.set(o.customerId, [...(titles.get(o.customerId) ?? []), vehicleKey(o.title)]);
  return (customerId: string, plate: string) => {
    const key = vehicleKey(plate);
    return planned.has(`${customerId}:${key}`) || !!titles.get(customerId)?.some((t) => t.includes(key));
  };
}

/**
 * The vehicles that need a visit and why, out of `keep`. One that already has an open work order or visit is left out,
 * so nobody is sent twice. Repairs come before the service.
 */
async function needs(db: AppDb, user: CurrentUser, ds: DsUser, keep: (vehicleId: string) => boolean) {
  const all = (await towerService.health(db, user, towerScope(ds))).filter((v) => v.state !== "OUT" && keep(v.id));
  if (!all.length) return [];
  const customerIds = [...new Set(all.map((v) => v.customerId))];
  const [tasks, isPlanned, ...fleets] = await Promise.all([
    db.ndDeviceTask.findMany({ where: { closedAt: null }, select: { kind: true, device: { select: { vehicleNo: true } } } }),
    plannedWork(db, user, customerIds),
    ...customerIds.map(async (id) => [id, (await loadFleet(inClient(ds, id)!)).vmap] as const),
  ]);
  const vmaps = new Map(fleets);
  const task = new Map(tasks.map((t) => [vehicleKey(t.device.vehicleNo), t.kind]));

  return all.flatMap((v): (typeof v & Need)[] => {
    if (isPlanned(v.customerId, v.plate)) return [];
    const nd = task.get(vehicleKey(v.plate));
    const last = v.tower?.lastSeenAt;
    const why: string[] = [];
    if (nd === "REMOVAL") why.push("Permanent device to take out");
    if (nd === "REDO") why.push("Permanent device to redo");
    if (v.state === "OFFLINE") why.push(last ? `Offline ${Math.max(2, Math.floor((Date.now() - last.getTime()) / DAY))} days` : "Never online");
    if (v.blocked > 0) why.push("Camera blocked");
    const repair = why.length > 0;
    const d = vmaps.get(v.customerId)?.[v.code];
    if (d?.dueQ && !d.servicedQ) why.push(d.rag === "r" ? "Service missed last quarter" : "Service due this quarter");
    if (!why.length) return [];
    return [{ ...v, kind: nd === "REMOVAL" ? "REMOVAL" : repair ? "REDO" : "SERVICE", why }];
  });
}

/** A technician work can be given to: one of the technician app, or Core9's own of the DriveSense service. */
async function technician(db: AppDb, id: string) {
  const t = await db.user.findFirst({
    where: { id, isActive: true, role: { in: ["TECHNICIAN", "STANDARD_USER"] } },
    select: { id: true, fullName: true, email: true, role: true, transporters: true },
  });
  if (!t || (t.role === "STANDARD_USER" && !isCore9Email(t.email, env.CORE9_DOMAINS))) throw new NotFoundError("Technician", id);
  return t;
}

/** The next free hour of a technician, from now. */
async function freeSlot(db: AppDb, technicianId: string) {
  const booked = await db.appointment.findMany({
    where: { technicianId, status: { in: ["SCHEDULED", "EN_ROUTE", "ON_SITE"] }, scheduledEnd: { gt: new Date() } },
    orderBy: { scheduledStart: "asc" },
    select: { scheduledStart: true, scheduledEnd: true },
  });
  const step = 5 * 60_000;
  let start = Math.ceil(Date.now() / step) * step;
  for (const b of booked) {
    if (b.scheduledStart.getTime() >= start + VISIT_MIN * 60_000) break;
    start = Math.max(start, Math.ceil(b.scheduledEnd.getTime() / step) * step);
  }
  return new Date(start);
}

/** A planned visit on the "My work" list of a DriveSense technician, who is told. `one`: the person working in the vehicle's client. */
export async function planVisit(
  db: AppDb,
  one: DsUser,
  fleet: Awaited<ReturnType<typeof loadFleet>>,
  v: { code: string; plate: string },
  kind: NearbyKind,
  tech: { id: string; fullName: string },
  note: string,
) {
  if (!canWriteRecords(one)) throw new ForbiddenError("You cannot plan visits for this client.");
  await recordsService.save(
    dsDbFor(one),
    one,
    fleet,
    null,
    {
      type: kind === "REMOVAL" ? "Device Removal" : kind === "REDO" ? "Redo Service" : "Service",
      vid: v.code,
      date: todayIn(one.client.timeZone),
      time: "",
      status: "Scheduled",
      techName: tech.fullName,
      po: "",
      device: "",
      newDevice: "",
      deviceOwner: "",
      removeTo: "",
      leaving: false,
      tampering: [],
      checks: {},
      hwCheck: {},
      notes: note,
      location: "",
      gps: null,
      sig: null,
    },
    { extra: { assignedTo: { id: tech.id, name: tech.fullName } } },
  );
  await db.notification.createMany({
    data: [{ companyId: one.client.companyId, userId: tech.id, title: `${NEARBY_LABEL[kind]}: ${v.plate}`, body: note, link: "/ds/field" }],
  });
}

export const nearbyService = {
  /** The picked client's vehicles around a technician's newest position that need a visit, nearest first. */
  async list(db: AppDb, user: CurrentUser, ds: DsUser | null, technicianId: string): Promise<NearbyVehicle[]> {
    await technician(db, technicianId);
    const here = await db.technicianLocation.findFirst({
      where: { technicianId, recordedAt: { gte: new Date(Date.now() - DAY) } },
      orderBy: { recordedAt: "desc" },
      select: { latitude: true, longitude: true },
    });
    if (!here || !ds) return [];
    const at: Point = { lat: Number(here.latitude), lng: Number(here.longitude) };
    const close = new Map(
      [...(await lastPositions(db, companyOf(user)))].flatMap(([id, p]) => {
        const km = distanceKm(at.lat, at.lng, p.lat, p.lng);
        return km <= NEARBY_KM ? [[id, { ...p, km }] as const] : [];
      }),
    );
    if (!close.size) return [];
    const rows = (await needs(db, user, ds, (id) => close.has(id)))
      .map((v): NearbyVehicle => {
        const p = close.get(v.id)!;
        return {
          id: v.id,
          plate: v.plate,
          customer: v.customer.shortName ?? v.customer.name,
          transporter: v.transporter,
          kind: v.kind,
          why: v.why,
          lat: p.lat,
          lng: p.lng,
          seenAt: p.at.toISOString(),
          km: Math.round(p.km * 10) / 10,
        };
      })
      .sort((a, b) => a.km - b.km);
    // Services are due for most of a fleet: they must not push the repairs off the list.
    const some = (service: boolean) => rows.filter((v) => (v.kind === "SERVICE") === service).slice(0, SHOW);
    return [...some(false), ...some(true)].sort((a, b) => a.km - b.km);
  },

  /**
   * Gives the vehicle to the technician: a work order in their next free hour for the technician app, or a planned visit
   * on "My work" for a DriveSense technician. They are told by a notification.
   */
  async assign(db: AppDb, user: CurrentUser, ds: DsUser | null, input: AssignNearbyInput): Promise<{ message: string }> {
    const companyId = companyOf(user);
    const tech = await technician(db, input.technicianId);
    const v = ds ? (await needs(db, user, ds, (id) => id === input.vehicleId))[0] : undefined;
    if (!v) throw new ConflictError("This vehicle is already planned, or it no longer needs a visit. Refresh the list.");
    if (tech.transporters.length && !inScope(v.transporter, tech.transporters))
      throw new BadRequestError(`${tech.fullName} does not work on this transporter.`);
    const p = (await lastPositions(db, companyId)).get(v.id);
    const note = v.why.join(", ");
    const label = NEARBY_LABEL[input.kind];
    const tell = (link: string) =>
      db.notification.createMany({ data: [{ companyId, userId: tech.id, title: `${label}: ${v.plate}`, body: note, link }] });

    if (tech.role === "TECHNICIAN") {
      const company = await db.company.findFirst({ where: { id: companyId }, select: { timeZone: true } });
      const tz = company?.timeZone ?? "Asia/Karachi";
      const start = await freeSlot(db, tech.id);
      const number = await db.$withTx(async () => {
        const wo = await workOrdersService.create(db, user, {
          customerId: v.customerId,
          addressId: "",
          assetId: "",
          title: `${label} ${v.plate}`,
          description: [
            note,
            v.transporter && `Transporter: ${v.transporter}`,
            p && `Last seen ${formatIn(p.at, tz)}: ${mapLink(p.lat, p.lng)}`,
          ]
            .filter(Boolean)
            .join("\n"),
          priority: input.kind === "SERVICE" ? "MEDIUM" : "HIGH",
          dueDate: "",
          checklistTemplateId: "",
        });
        await schedulingService.schedule(db, user, wo.id, {
          technicianId: tech.id,
          start: formatIn(start, tz, "yyyy-MM-dd'T'HH:mm"),
          durationMin: VISIT_MIN,
        });
        await tell(`/my-jobs/${wo.id}`);
        return wo.number;
      });
      return { message: `${number} given to ${tech.fullName}, ${formatIn(start, tz, "d MMM HH:mm")}.` };
    }

    const one = inClient(ds!, v.customerId)!;
    await planVisit(db, one, await loadFleet(one), v, input.kind, tech, note);
    return { message: `${v.plate} is on ${tech.fullName}'s My work list.` };
  },
};
