import "server-only";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { ForbiddenError } from "@/lib/errors";
import type { Place } from "@/lib/geo";
import { trackOf } from "@/modules/ds/records/records.track";
import type { JobStop } from "./field.schema";

const placeAt = (at: Date, lat: unknown, lng: unknown, accuracy: number | null = null): Place => ({
  at: at.toISOString(),
  lat: lat == null ? null : Number(lat),
  lng: lng == null ? null : Number(lng),
  accuracy,
});

/**
 * Where each technician started and ended their work between two moments, newest first: the jobs of the technician app
 * (check-in and check-out), the visits of the DriveSense service, and the installation forms (saved on site: an end only).
 */
export async function jobStops(db: AppDb, actor: CurrentUser, from: Date, to: Date): Promise<JobStop[]> {
  const companyId = actor.companyId;
  if (!companyId) throw new ForbiddenError("This page needs a company account.");
  const range = { gte: from, lt: to };
  const [sheets, visits, installs] = await Promise.all([
    db.timeSheet.findMany({
      where: { OR: [{ checkInAt: range }, { checkOutAt: range }] },
      select: { ...SHEET, technician: { select: { fullName: true } }, appointment: { select: { workOrder: { select: WORK_ORDER } } } },
      take: 2000,
    }),
    // This table belongs to the DriveSense side, so the company is named here.
    db.serviceRecord.findMany({
      where: { companyId, deletedAt: null, source: "PORTAL", updatedAt: { gte: from }, createdAt: { lt: to } },
      select: { id: true, code: true, type: true, plate: true, extra: true, customer: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
      take: 5000,
    }),
    db.installation.findMany({
      where: { fillAt: range },
      select: {
        id: true, kind: true, vehicleNo: true, createdById: true, latitude: true, longitude: true,
        fillAt: true, fillLatitude: true, fillLongitude: true, fillAccuracy: true, customer: { select: { name: true } },
      },
      take: 2000,
    }),
  ]);
  const ids = [...new Set(installs.flatMap((i) => i.createdById ?? []))];
  const names = new Map(
    ids.length ? (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]) : [],
  );
  const within = (p?: Place) => !!p && new Date(p.at) >= from && new Date(p.at) < to;

  const rows: JobStop[] = [
    ...sheets.map((s): JobStop => {
      const w = s.appointment.workOrder;
      const a = w.address;
      return {
        id: s.id,
        technician: s.technician.fullName,
        what: `${w.number} ${w.title}`,
        customer: w.customer.name,
        href: `/work-orders/${w.id}`,
        site: a?.latitude != null && a.longitude != null ? { lat: Number(a.latitude), lng: Number(a.longitude) } : null,
        ...ends(s),
      };
    }),
    ...visits.flatMap((v): JobStop[] => {
      const { start, end } = trackOf(v.extra);
      if (!within(start) && !within(end)) return [];
      return [
        {
          id: v.id,
          technician: (start ?? end)!.by,
          what: `${v.type} · ${v.plate ?? "No vehicle"}`,
          customer: v.customer.name,
          href: `/ds/records/${encodeURIComponent(v.code)}`,
          site: null,
          start: start ?? null,
          end: end ?? null,
        },
      ];
    }),
    ...installs.map((i): JobStop => ({
      id: i.id,
      technician: names.get(i.createdById ?? "") ?? "Not recorded",
      what: `${i.kind[0]}${i.kind.slice(1).toLowerCase()} · ${i.vehicleNo}`,
      customer: i.customer?.name ?? "",
      href: `/installations/${i.id}`,
      site: i.latitude != null && i.longitude != null ? { lat: Number(i.latitude), lng: Number(i.longitude) } : null,
      start: null,
      end: placeAt(i.fillAt!, i.fillLatitude, i.fillLongitude, i.fillAccuracy),
    })),
  ];
  const last = (s: JobStop) => s.end?.at ?? s.start?.at ?? "";
  return rows.sort((a, b) => last(b).localeCompare(last(a)));
}

const SHEET = { id: true, checkInAt: true, checkInLat: true, checkInLng: true, checkOutAt: true, checkOutLat: true, checkOutLng: true } as const;
const WORK_ORDER = {
  id: true, number: true, title: true,
  customer: { select: { name: true } },
  address: { select: { latitude: true, longitude: true } },
} as const;

type Sheet = { checkInAt: Date; checkInLat: unknown; checkInLng: unknown; checkOutAt: Date | null; checkOutLat: unknown; checkOutLng: unknown };
const ends = (s: Sheet) => ({
  start: placeAt(s.checkInAt, s.checkInLat, s.checkInLng),
  end: s.checkOutAt ? placeAt(s.checkOutAt, s.checkOutLat, s.checkOutLng) : null,
});

/** Where the technician was on one work order: one line pair per time they were on site (a hold ends one). */
export async function workOrderStops(db: AppDb, workOrderId: string) {
  const rows = await db.timeSheet.findMany({
    where: { appointment: { workOrderId } },
    orderBy: { checkInAt: "asc" },
    select: { ...SHEET, technician: { select: { fullName: true } } },
  });
  return rows.map((s) => ({ id: s.id, technician: s.technician.fullName, ...ends(s) }));
}
