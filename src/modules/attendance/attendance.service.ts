import "server-only";
import { Prisma, type Attendance } from "@prisma/client";
import {
  ATTENDANCE,
  FENCE_LABEL,
  JOB_RADIUS_M,
  checkFence,
  endedAway,
  isOff,
  metresFrom,
  type AttendanceEntry,
  type FenceState,
  type MyAttendance,
  type PlaceInput,
  type PlaceRow,
  type Site,
  type TeamRow,
  type WorkOption,
} from "./attendance.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";
import type { Fix } from "@/lib/geo";
import { baseType, deleteStoredFile, nameForType, safeFileName, saveFile } from "@/lib/storage";
import { dayRangeUtc, formatIn, fromCompanyTime, todayIn } from "@/lib/tz";
import { dateOnly, dateOrNull } from "@/lib/validation";
import { hasPermission } from "@/lib/permissions";
import { assertMine, fieldService } from "@/modules/field";

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};
const zoneOf = async (db: AppDb, companyId: string) => (await db.company.findFirst({ where: { id: companyId }, select: { timeZone: true } }))?.timeZone ?? "UTC";
const dec = (n: number) => new Prisma.Decimal(n.toFixed(6));
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const TECHNICIANS = { role: "TECHNICIAN", isActive: true } as const;
const OTHER_PLACE = "Other place";

const fixOf = (lat: unknown, lng: unknown, accuracy: number | null): Fix | null =>
  lat == null || lng == null ? null : { lat: Number(lat), lng: Number(lng), accuracy: accuracy ?? 0 };

function entryOf(a: Attendance, technician: string, tz: string): AttendanceEntry {
  const clock = (d: Date) => {
    const other = formatIn(d, tz, "yyyy-MM-dd") !== dateOnly(a.day);
    return formatIn(d, tz, other ? "d MMM HH:mm" : "HH:mm");
  };
  return {
    id: a.id,
    technicianId: a.technicianId,
    technician,
    day: dateOnly(a.day)!,
    place: a.placeName,
    workOrderId: a.workOrderId,
    site: a.siteLat != null && a.siteLng != null && a.radiusM != null ? { lat: Number(a.siteLat), lng: Number(a.siteLng), radius: a.radiusM } : null,
    fence: a.fence as FenceState,
    startAt: a.startAt.toISOString(),
    start: clock(a.startAt),
    startFix: fixOf(a.startLat, a.startLng, a.startAccuracy),
    startDistanceM: a.startDistanceM,
    startPhotoId: a.startPhotoId,
    endAt: a.endAt?.toISOString() ?? null,
    end: a.endAt ? clock(a.endAt) : "",
    endFix: fixOf(a.endLat, a.endLng, a.endAccuracy),
    endDistanceM: a.endDistanceM,
    endPhotoId: a.endPhotoId,
    away: endedAway(a),
    endedBy: a.endedBy ?? "",
    minutes: a.endAt ? Math.max(0, Math.round((a.endAt.getTime() - a.startAt.getTime()) / 60_000)) : null,
  };
}

/** Keeps the selfie, runs `write` with its new id, and throws the file away when that fails. */
async function withSelfie<T>(db: AppDb, companyId: string, entryId: string, file: File, write: (photoId: string) => Promise<T>): Promise<T> {
  if (!baseType(file.type).startsWith("image/")) throw new BadRequestError("Take a picture of yourself.", { file: ["Take a picture of yourself."] });
  const stored = await saveFile(companyId, file, { compress: true });
  try {
    return await db.$withTx(async () => {
      const photo = await db.attachment.create({
        data: {
          companyId,
          entityType: ATTENDANCE,
          entityId: entryId,
          fileName: nameForType(safeFileName(file.name), stored.contentType),
          storageKey: stored.key,
          thumbKey: stored.thumbKey ?? null,
          contentType: stored.contentType,
          sizeBytes: stored.size,
          kind: "PHOTO",
        },
        select: { id: true },
      });
      return write(photo.id);
    });
  } catch (e) {
    await deleteStoredFile(stored.key);
    if (stored.thumbKey) await deleteStoredFile(stored.thumbKey);
    throw e;
  }
}

const siteOf = (lat: unknown, lng: unknown, radius: number): Site | null => (lat == null || lng == null ? null : { lat: Number(lat), lng: Number(lng), radius });

/** Where this technician may work today: the places the office gave them, and their open jobs up to today. */
async function optionsOf(db: AppDb, technicianId: string, tz: string, today: string): Promise<WorkOption[]> {
  const [places, visits] = await Promise.all([
    db.workPlace.findMany({ where: { isActive: true, technicians: { some: { technicianId } } }, orderBy: { name: "asc" } }),
    db.appointment.findMany({
      where: {
        technicianId,
        status: { not: "CANCELLED" },
        scheduledStart: { lt: dayRangeUtc(today, tz).end },
        workOrder: { deletedAt: null, status: { in: ["SCHEDULED", "DISPATCHED", "IN_PROGRESS", "ON_HOLD"] } },
      },
      orderBy: { scheduledStart: "asc" },
      take: 50,
      select: {
        scheduledStart: true,
        workOrder: { select: { id: true, number: true, title: true, customer: { select: { name: true } }, address: { select: { addressLine: true, latitude: true, longitude: true } } } },
      },
    }),
  ]);
  const jobs = new Map(
    visits.map(({ workOrder: w, scheduledStart }): [string, WorkOption] => [
      w.id,
      {
        workOrderId: w.id,
        name: `${w.number} ${w.title}`,
        note: [formatIn(scheduledStart, tz, "HH:mm"), w.customer.name, w.address?.addressLine].filter(Boolean).join(" · "),
        site: siteOf(w.address?.latitude, w.address?.longitude, JOB_RADIUS_M),
      },
    ]),
  );
  return [
    ...jobs.values(),
    ...places.map((p): WorkOption => ({ placeId: p.id, name: p.name, note: `Within ${p.radiusM} m`, site: siteOf(p.latitude, p.longitude, p.radiusM) })),
  ];
}

/** Moves the job along with the attendance. The attendance stands either way, so a refusal is only told. */
async function moveJob(db: AppDb, actor: CurrentUser, workOrderId: string, to: "start" | "done" | "later", fix: Fix | null): Promise<string | null> {
  const job = await db.workOrder.findFirst({ where: { id: workOrderId }, select: { status: true } });
  if (!job) return null;
  const action =
    to === "start"
      ? job.status === "ON_HOLD" ? "resume" : job.status === "SCHEDULED" || job.status === "DISPATCHED" ? "start" : null
      : job.status === "IN_PROGRESS" ? (to === "done" ? "complete" : "hold") : null;
  if (!action) return null;
  const location = fix && { latitude: fix.lat, longitude: fix.lng, accuracy: fix.accuracy };
  try {
    await fieldService.transition(db, actor, workOrderId, { action, location, reason: action === "hold" ? "Left the site, to be continued" : undefined });
    return null;
  } catch (e) {
    if (e instanceof AppError) return e.message;
    throw e;
  }
}

export const attendanceService = {
  /** Where this technician is on duty right now, or null. */
  async current(db: AppDb, actor: CurrentUser): Promise<AttendanceEntry | null> {
    const row = await db.attendance.findFirst({ where: { technicianId: actor.id, endAt: null } });
    return row && entryOf(row, actor.fullName, await zoneOf(db, companyOf(actor)));
  },

  /** The technician's own page: where they are on duty now, where they may start, and their last two weeks. */
  async mine(db: AppDb, actor: CurrentUser): Promise<MyAttendance> {
    const tz = await zoneOf(db, companyOf(actor));
    const today = todayIn(tz);
    const [rows, options, rule] = await Promise.all([
      db.attendance.findMany({
        where: { technicianId: actor.id, OR: [{ endAt: null }, { day: { gte: new Date(dateOf(today).getTime() - 14 * 86_400_000) } }] },
        orderBy: { startAt: "desc" },
        take: 60,
      }),
      optionsOf(db, actor.id, tz, today),
      db.attendanceRule.findFirst({ where: { technicianId: actor.id } }),
    ]);
    const entries = rows.map((r) => entryOf(r, actor.fullName, tz));
    const off = isOff(rule, today);
    return { today, open: entries.find((e) => !e.endAt) ?? null, entries: entries.filter((e) => e.endAt), options, checkOff: off, offReason: off ? (rule?.reason ?? "") : "", anywhere: options.length === 0 };
  },

  /** Starts a stay with a selfie. Outside the place it is refused, unless the office switched the check off. */
  async start(db: AppDb, actor: CurrentUser, input: { placeId?: string; workOrderId?: string; fix: Fix | null }, file: File) {
    const companyId = companyOf(actor);
    const tz = await zoneOf(db, companyId);
    const now = new Date();
    const today = todayIn(tz, now);
    const open = await db.attendance.findFirst({ where: { technicianId: actor.id, endAt: null }, select: { placeName: true } });
    if (open) throw new ConflictError(`You are still on duty at ${open.placeName}. End that first.`);
    const off = isOff(await db.attendanceRule.findFirst({ where: { technicianId: actor.id } }), today);
    if (input.workOrderId) await assertMine(db, actor, input.workOrderId, true);
    const options = await optionsOf(db, actor.id, tz, today);
    const chosen = options.find((o) => (input.workOrderId ? o.workOrderId === input.workOrderId : !!input.placeId && o.placeId === input.placeId));
    if (!chosen && (input.workOrderId || input.placeId)) throw new ConflictError("This place is no longer on your list. Refresh the page.");
    // "Other place" is only for somebody without a place of their own, or without the location check.
    if (!chosen && !off && options.length) throw new BadRequestError("Choose where you are working.");
    const name = chosen?.name ?? OTHER_PLACE;
    const site = chosen?.site ?? null;
    const check = checkFence({ site, fix: input.fix, off, name, job: !!input.workOrderId });
    if ("refuse" in check) throw new ConflictError(check.refuse, undefined, "OUTSIDE_AREA");

    const id = crypto.randomUUID();
    try {
      await withSelfie(db, companyId, id, file, (startPhotoId) =>
        db.attendance.create({
          data: {
            id,
            companyId,
            technicianId: actor.id,
            day: dateOf(today),
            placeId: chosen?.placeId ?? null,
            workOrderId: chosen?.workOrderId ?? null,
            placeName: name,
            siteLat: site && dec(site.lat),
            siteLng: site && dec(site.lng),
            radiusM: site?.radius ?? null,
            fence: check.fence,
            startAt: now,
            startLat: input.fix && dec(input.fix.lat),
            startLng: input.fix && dec(input.fix.lng),
            startAccuracy: input.fix && Math.round(input.fix.accuracy),
            startDistanceM: metresFrom(input.fix, site),
            startPhotoId,
          },
        }),
      );
    } catch (e) {
      // Pressed twice: the first one counts.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ConflictError("You are already on duty. End that first.");
      throw e;
    }
    return { id, jobNote: chosen?.workOrderId ? await moveJob(db, actor, chosen.workOrderId, "start", input.fix) : null };
  },

  /** Ends the stay with a selfie. Never refused for the distance: it is stored and shown to the office. */
  async end(db: AppDb, actor: CurrentUser, id: string, input: { fix: Fix | null; job?: "done" | "later" }, file: File) {
    const companyId = companyOf(actor);
    const a = await db.attendance.findFirst({ where: { id, technicianId: actor.id } });
    if (!a) throw new NotFoundError("Attendance", id);
    if (a.endAt) throw new ConflictError("This was already ended.");
    const site = a.radiusM == null ? null : siteOf(a.siteLat, a.siteLng, a.radiusM);
    await withSelfie(db, companyId, id, file, (endPhotoId) =>
      db.attendance.update({
        where: { id },
        data: {
          endAt: new Date(),
          endLat: input.fix && dec(input.fix.lat),
          endLng: input.fix && dec(input.fix.lng),
          endAccuracy: input.fix && Math.round(input.fix.accuracy),
          endDistanceM: metresFrom(input.fix, site),
          endPhotoId,
        },
      }),
    );
    return { id, jobNote: a.workOrderId && input.job ? await moveJob(db, actor, a.workOrderId, input.job, input.fix) : null };
  },

  /** One day for the office: every entry, what is still open from an earlier day, and who has not started. */
  async day(db: AppDb, actor: CurrentUser, day: string) {
    const tz = await zoneOf(db, companyOf(actor));
    const today = todayIn(tz);
    const [rows, team] = await Promise.all([
      db.attendance.findMany({
        where: day === today ? { OR: [{ day: dateOf(day) }, { endAt: null }] } : { day: dateOf(day) },
        orderBy: { startAt: "asc" },
        include: { technician: { select: { fullName: true } } },
      }),
      db.user.findMany({ where: TECHNICIANS, orderBy: { fullName: "asc" }, select: { id: true, fullName: true } }),
    ]);
    const entries = rows.map((r) => entryOf(r, r.technician.fullName, tz));
    const here = new Set(entries.filter((e) => e.day === day || !e.endAt).map((e) => e.technicianId));
    return { today, entries, missing: team.filter((t) => !here.has(t.id)).map((t) => ({ id: t.id, name: t.fullName })) };
  },

  /** The technician forgot to end: the office enters the time (on the day it started, or the next morning). */
  async endByOffice(db: AppDb, actor: CurrentUser, id: string, time: string) {
    const a = await db.attendance.findFirst({ where: { id } });
    if (!a) throw new NotFoundError("Attendance", id);
    if (a.endAt) throw new ConflictError("This was already ended.");
    const tz = await zoneOf(db, companyOf(actor));
    let endAt = fromCompanyTime(`${formatIn(a.startAt, tz, "yyyy-MM-dd")}T${time}:00`, tz);
    if (endAt <= a.startAt) endAt = new Date(endAt.getTime() + 86_400_000);
    if (endAt > new Date()) throw new BadRequestError("This time is still to come.", { time: ["This time is still to come."] });
    await db.attendance.update({ where: { id }, data: { endAt, endedBy: actor.fullName } });
  },

  async places(db: AppDb): Promise<PlaceRow[]> {
    const rows = await db.workPlace.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, include: { technicians: { select: { technicianId: true } } } });
    return rows.map((p) => ({ id: p.id, name: p.name, lat: Number(p.latitude), lng: Number(p.longitude), radiusM: p.radiusM, technicianIds: p.technicians.map((t) => t.technicianId) }));
  },

  async savePlace(db: AppDb, actor: CurrentUser, input: PlaceInput) {
    const companyId = companyOf(actor);
    const wanted = [...new Set(input.technicianIds)];
    const known = await db.user.count({ where: { id: { in: wanted }, role: "TECHNICIAN" } });
    if (known !== wanted.length) throw new BadRequestError("Choose technicians from the list.", { technicianIds: ["Choose technicians from the list."] });
    const data = { name: input.name, latitude: dec(input.lat), longitude: dec(input.lng), radiusM: input.radiusM };
    return db.$withTx(async () => {
      if (input.id && !(await db.workPlace.findFirst({ where: { id: input.id, isActive: true }, select: { id: true } }))) throw new NotFoundError("Work place", input.id);
      const place = input.id
        ? await db.workPlace.update({ where: { id: input.id }, data, select: { id: true } })
        : await db.workPlace.create({ data: { companyId, ...data }, select: { id: true } });
      await db.workPlaceAssignment.deleteMany({ where: { placeId: place.id, technicianId: { notIn: wanted } } });
      const have = new Set((await db.workPlaceAssignment.findMany({ where: { placeId: place.id }, select: { technicianId: true } })).map((x) => x.technicianId));
      const add = wanted.filter((t) => !have.has(t));
      if (add.length) await db.workPlaceAssignment.createMany({ data: add.map((technicianId) => ({ companyId, placeId: place.id, technicianId })) });
      return place;
    });
  },

  /** Taken off the list; the entries made there keep their name and position. */
  async removePlace(db: AppDb, id: string) {
    const { count } = await db.workPlace.updateMany({ where: { id, isActive: true }, data: { isActive: false } });
    if (!count) throw new NotFoundError("Work place", id);
  },

  /** Every technician with their places and their location check. */
  async team(db: AppDb, actor: CurrentUser): Promise<TeamRow[]> {
    const today = todayIn(await zoneOf(db, companyOf(actor)));
    const rows = await db.user.findMany({
      where: TECHNICIANS,
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, attendanceRule: true, workPlaces: { where: { place: { isActive: true } }, select: { place: { select: { name: true } } } } },
    });
    return rows.map((u) => {
      const off = isOff(u.attendanceRule, today);
      const r = off ? u.attendanceRule : null;
      return { id: u.id, name: u.fullName, places: u.workPlaces.map((w) => w.place.name).sort(), off, until: dateOnly(r?.offUntil ?? null) ?? "", reason: r?.reason ?? "", setBy: r?.setBy ?? "" };
    });
  },

  async setRule(db: AppDb, actor: CurrentUser, input: { technicianId: string; off: boolean; until: string; reason: string }) {
    const companyId = companyOf(actor);
    const tech = await db.user.findFirst({ where: { id: input.technicianId, role: "TECHNICIAN" }, select: { id: true } });
    if (!tech) throw new NotFoundError("Technician", input.technicianId);
    if (input.off && input.until && input.until < todayIn(await zoneOf(db, companyId))) throw new BadRequestError("Choose today or a later day.", { until: ["Choose today or a later day."] });
    const data = { fenceOff: input.off, offUntil: input.off ? dateOrNull(input.until) : null, reason: input.off ? input.reason : null, setBy: actor.fullName };
    await db.attendanceRule.upsert({ where: { technicianId: tech.id }, create: { companyId, technicianId: tech.id, ...data }, update: data });
  },

  /** The counters: now, and people on duty per day. */
  async numbers(db: AppDb, actor: CurrentUser, days: string[]) {
    const { today, entries, missing } = await this.day(db, actor, todayIn(await zoneOf(db, companyOf(actor))));
    const [team, perDay] = await Promise.all([
      this.team(db, actor),
      db.attendance.findMany({ where: { day: { in: days.map(dateOf) } }, distinct: ["day", "technicianId"], select: { day: true } }),
    ]);
    return {
      onDuty: entries.filter((e) => !e.endAt && e.day === today).length,
      forgotten: entries.filter((e) => !e.endAt && e.day < today).length,
      missing: missing.length,
      checkOff: team.filter((t) => t.off).length,
      noPlace: team.filter((t) => !t.places.length).length,
      perDay: days.map((d) => ({ day: d, value: perDay.filter((p) => dateOnly(p.day) === d).length })),
    };
  },

  async excel(db: AppDb, actor: CurrentUser, from: string, to: string): Promise<Buffer> {
    if (to < from) throw new BadRequestError("The last day is before the first one.");
    const tz = await zoneOf(db, companyOf(actor));
    const rows = await db.attendance.findMany({
      where: { day: { gte: dateOf(from), lte: dateOf(to) } },
      orderBy: [{ day: "asc" }, { startAt: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      include: { technician: { select: { fullName: true } } },
    });
    if (rows.length > EXPORT_MAX_ROWS) throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} entries. Choose fewer days.`);
    return buildWorkbook({
      name: "Attendance",
      headers: ["Date", "Technician", "Place", "Start", "End", "Hours", "Location check", "Metres from place at start", "Metres from place at end", "End entered by"],
      widths: [12, 24, 36, 16, 16, 10, 22, 16, 16, 22],
      rows: rows.map((r) => {
        const e = entryOf(r, r.technician.fullName, tz);
        return [e.day, e.technician, e.place, e.start, e.end || "Still on duty", e.minutes == null ? null : Math.round((e.minutes / 60) * 100) / 100, FENCE_LABEL[e.fence], e.startDistanceM, e.endDistanceM, e.endedBy];
      }),
    });
  },

  /** A selfie opens for the person on it, and for the office with the right to see attendance. */
  async canOpenPhoto(db: AppDb, actor: CurrentUser, entryId: string) {
    if (actor.role === "TECHNICIAN") return !!(await db.attendance.findFirst({ where: { id: entryId, technicianId: actor.id }, select: { id: true } }));
    return (actor.role === "ADMIN" || actor.role === "DISPATCHER") && (!actor.customRoleId || hasPermission(actor.permissions, "attendance:view"));
  },
};
