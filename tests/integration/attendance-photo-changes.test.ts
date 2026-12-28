/**
 * Attendance with a selfie and a location check, and picture changes that wait for an admin.
 * Runs against the seeded dev database (Demo company) and removes what it creates.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TINY_PNG } from "../helpers/images";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { permissionForApi, permissionForPage } from "@/lib/permissions";
import { todayIn } from "@/lib/tz";
import { attendanceService } from "@/modules/attendance";
import { photoChangesService } from "@/modules/photo-changes";
import { schedulingService } from "@/modules/scheduling";
import { workOrdersService } from "@/modules/work-orders";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
const OFFICE = { lat: 31.5204, lng: 74.3587 };
const here = { ...OFFICE, accuracy: 10 };
const far = { lat: 31.6, lng: 74.3587, accuracy: 10 };
const selfie = () => new File([TINY_PNG], "me.png", { type: "image/png" });

let companyId: string;
let customerId: string;
let tz: string;
let dispatcher: CurrentUser;
let admin: CurrentUser;
let techA: CurrentUser;
let techB: CurrentUser;
let db: AppDb;
let dbA: AppDb;
let dbB: AppDb;
let placeId: string;
const woIds: string[] = [];
const installs: string[] = [];

const asUser = (u: { id: string; role: string; companyId: string | null; fullName: string; email: string }) =>
  ({ id: u.id, role: u.role, customRoleId: null, customRoleName: null, permissions: [], companyId: u.companyId, fullName: u.fullName, email: u.email, via: "session" }) as CurrentUser;

const end = (d: AppDb, who: CurrentUser, id: string, job?: "done" | "later", fix: typeof here | null = here) => attendanceService.end(d, who, id, { fix, job }, selfie());

beforeAll(async () => {
  const [d, a, b] = await Promise.all(["dispatcher", "tech1", "tech2"].map((n) => owner.user.findFirstOrThrow({ where: { email: `${n}@demo.local` } })));
  companyId = d.companyId!;
  tz = (await owner.company.findFirstOrThrow({ where: { id: companyId } })).timeZone;
  dispatcher = asUser(d);
  admin = { ...dispatcher, role: "ADMIN" };
  techA = asUser(a);
  techB = asUser(b);
  db = createDb(tenantContext(companyId, d.id));
  dbA = createDb(tenantContext(companyId, a.id));
  dbB = createDb(tenantContext(companyId, b.id));
  customerId = (await owner.customer.findFirstOrThrow({ where: { companyId, deletedAt: null } })).id;
  placeId = (await attendanceService.savePlace(db, dispatcher, { name: `Office ${stamp}`, ...OFFICE, radiusM: 200, technicianIds: [techA.id, techB.id] })).id;
});

afterAll(async () => {
  const techs = { in: [techA.id, techB.id] };
  const stays = (await owner.attendance.findMany({ where: { technicianId: techs }, select: { id: true } })).map((x) => x.id);
  const changes = await owner.photoChange.findMany({ where: { requestedById: techs } });
  const owners = [...stays, ...woIds, ...installs, ...changes.map((c) => c.attachmentId)];
  const files = await owner.attachment.findMany({ where: { entityId: { in: owners } }, select: { id: true, storageKey: true } });
  for (const f of files) await rm(path.resolve(process.env.UPLOAD_DIR ?? "./uploads", f.storageKey), { force: true });
  await owner.attachment.deleteMany({ where: { entityId: { in: owners } } });
  await owner.photoChange.deleteMany({ where: { requestedById: techs } });
  await owner.attendance.deleteMany({ where: { technicianId: techs } });
  await owner.attendanceRule.deleteMany({ where: { technicianId: techs } });
  await owner.workPlace.deleteMany({ where: { companyId, name: { endsWith: stamp } } });
  await owner.notification.deleteMany({ where: { title: { contains: "icture change" } } });
  await owner.installation.deleteMany({ where: { id: { in: installs } } });
  const where = { workOrderId: { in: woIds } };
  const visits = await owner.appointment.findMany({ where, select: { id: true } });
  await owner.timeSheet.deleteMany({ where: { appointmentId: { in: visits.map((x) => x.id) } } });
  await owner.appointment.deleteMany({ where });
  await owner.workOrderStatusChange.deleteMany({ where });
  await owner.workOrderNote.deleteMany({ where });
  await owner.workOrder.deleteMany({ where: { id: { in: woIds } } });
  await owner.auditLog.deleteMany({ where: { entityId: { in: [...owners, ...files.map((f) => f.id), ...changes.map((c) => c.id), placeId] } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("attendance", () => {
  it("starts only at the technician's own place, with a picture, one at a time", async () => {
    await expect(attendanceService.start(dbA, techA, { placeId, fix: far }, selfie())).rejects.toMatchObject({ code: "OUTSIDE_AREA" });
    await expect(attendanceService.start(dbA, techA, { placeId, fix: null }, selfie())).rejects.toBeInstanceOf(ConflictError);
    await expect(attendanceService.start(dbA, techA, { fix: here }, selfie())).rejects.toBeInstanceOf(BadRequestError);
    await expect(attendanceService.start(dbA, techA, { placeId, fix: here }, new File(["x"], "x.pdf", { type: "application/pdf" }))).rejects.toBeInstanceOf(BadRequestError);
    expect(await owner.attendance.count({ where: { technicianId: techA.id } })).toBe(0);

    const { id } = await attendanceService.start(dbA, techA, { placeId, fix: here }, selfie());
    await expect(attendanceService.start(dbA, techA, { placeId, fix: here }, selfie())).rejects.toBeInstanceOf(ConflictError);
    const me = await attendanceService.mine(dbA, techA);
    expect(me.open).toMatchObject({ id, place: `Office ${stamp}`, fence: "INSIDE", startDistanceM: 0 });

    // Only the person on it and the office see the picture; nobody ends it for them.
    expect(await attendanceService.canOpenPhoto(dbA, techA, id)).toBe(true);
    expect(await attendanceService.canOpenPhoto(dbB, techB, id)).toBe(false);
    expect(await attendanceService.canOpenPhoto(db, dispatcher, id)).toBe(true);
    await expect(end(dbB, techB, id)).rejects.toBeInstanceOf(NotFoundError);

    // The end is never refused for the distance: the office sees it.
    await end(dbA, techA, id, undefined, far);
    const day = await attendanceService.day(db, dispatcher, todayIn(tz));
    expect(day.entries.find((e) => e.id === id)).toMatchObject({ away: true, technician: techA.fullName });
    expect(day.missing.map((m) => m.id)).not.toContain(techA.id);
    await expect(end(dbA, techA, id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("lets a technician start anywhere while the office has the check off", async () => {
    await attendanceService.setRule(db, dispatcher, { technicianId: techA.id, off: true, until: "", reason: "Other site this week" });
    expect((await attendanceService.mine(dbA, techA)).checkOff).toBe(true);
    const { id } = await attendanceService.start(dbA, techA, { fix: far }, selfie());
    expect(await owner.attendance.findUniqueOrThrow({ where: { id } })).toMatchObject({ fence: "OFF", placeName: "Other place" });
    await end(dbA, techA, id);
    await attendanceService.setRule(db, dispatcher, { technicianId: techA.id, off: false, until: "", reason: "" });
    await expect(attendanceService.start(dbA, techA, { placeId, fix: far }, selfie())).rejects.toBeInstanceOf(ConflictError);
  });

  it("works at more than one place, and not at one taken off the list", async () => {
    const second = await attendanceService.savePlace(db, dispatcher, { name: `Depot ${stamp}`, lat: far.lat, lng: far.lng, radiusM: 100, technicianIds: [techB.id] });
    expect((await attendanceService.mine(dbB, techB)).options.filter((o) => o.placeId)).toHaveLength(2);
    for (const [place, fix] of [[placeId, here], [second.id, far]] as const) await end(dbB, techB, (await attendanceService.start(dbB, techB, { placeId: place, fix }, selfie())).id);
    await expect(attendanceService.start(dbA, techA, { placeId: second.id, fix: far }, selfie())).rejects.toBeInstanceOf(ConflictError);
    await attendanceService.removePlace(db, second.id);
    await expect(attendanceService.start(dbB, techB, { placeId: second.id, fix: far }, selfie())).rejects.toBeInstanceOf(ConflictError);
  });

  it("starts the job with the attendance, and pauses it at the end", async () => {
    const wo = await workOrdersService.create(db, dispatcher, { customerId, addressId: "", assetId: "", title: `Att ${stamp}`, description: "", priority: "MEDIUM", dueDate: "", checklistTemplateId: "" });
    woIds.push(wo.id);
    await schedulingService.schedule(db, dispatcher, wo.id, { technicianId: techA.id, start: `${todayIn(tz)}T09:00`, durationMin: 60 });
    const { id, jobNote } = await attendanceService.start(dbA, techA, { workOrderId: wo.id, fix: here }, selfie());
    expect(jobNote).toBeNull();
    const status = async () => (await owner.workOrder.findUniqueOrThrow({ where: { id: wo.id } })).status;
    expect(await status()).toBe("IN_PROGRESS");
    expect((await owner.attendance.findUniqueOrThrow({ where: { id } })).fence).toBe("NO_PIN");
    // The job needs its pictures first: the attendance ends all the same and says so.
    const done = await end(dbA, techA, id, "done");
    if (done.jobNote) expect(await status()).toBe("IN_PROGRESS");
    else expect(await status()).toBe("COMPLETED");
    expect((await owner.attendance.findUniqueOrThrow({ where: { id } })).endAt).not.toBeNull();

    await owner.workOrder.update({ where: { id: wo.id }, data: { status: "ON_HOLD" } });
    const again = await attendanceService.start(dbA, techA, { workOrderId: wo.id, fix: here }, selfie());
    expect(await status()).toBe("IN_PROGRESS");
    await end(dbA, techA, again.id, "later");
    expect(await status()).toBe("ON_HOLD");
    await expect(attendanceService.start(dbB, techB, { workOrderId: wo.id, fix: here }, selfie())).rejects.toThrow();
  });

  it("lets the office end a forgotten one, not in the future", async () => {
    const { id } = await attendanceService.start(dbB, techB, { placeId, fix: here }, selfie());
    await owner.attendance.update({ where: { id }, data: { startAt: new Date(Date.now() - 3 * 86_400_000), day: new Date(`${todayIn(tz, new Date(Date.now() - 3 * 86_400_000))}T00:00:00Z`) } });
    expect((await attendanceService.numbers(db, dispatcher, [todayIn(tz)])).forgotten).toBeGreaterThanOrEqual(1);
    await attendanceService.endByOffice(db, dispatcher, id, "17:00");
    const row = await owner.attendance.findUniqueOrThrow({ where: { id } });
    expect(row.endedBy).toBe(dispatcher.fullName);
    expect(row.endAt!.getTime()).toBeGreaterThan(row.startAt.getTime());
    await expect(attendanceService.endByOffice(db, dispatcher, id, "18:00")).rejects.toBeInstanceOf(ConflictError);
    expect((await attendanceService.excel(db, dispatcher, todayIn(tz), todayIn(tz))).length).toBeGreaterThan(1000);
  });

  it("has a right of its own", () => {
    expect(permissionForPage("/attendance/team")).toBe("attendance:view");
    expect(permissionForPage("/my-attendance")).toBe("field:view");
    expect(permissionForApi("/api/v1/attendance/export", "GET")).toBe("attendance:view");
  });
});

describe("picture changes", () => {
  const record = async (status: string, as = techA) => {
    const i = await owner.installation.create({
      data: { companyId, customerId, vehicleNo: `PC-${stamp}`, deviceId: `PC-${stamp}-${installs.length}`, installDate: new Date("2026-12-01"), location: "Lahore", deviceType: "DMS camera", deviceBrand: "", status, createdById: as.id },
    });
    installs.push(i.id);
    const p = await owner.attachment.create({
      data: { companyId, entityType: "INSTALLATION", entityId: i.id, fileName: "a.png", storageKey: `${companyId}/none-${stamp}-${installs.length}.png`, contentType: "image/png", sizeBytes: 1, kind: "PHOTO", slot: "FRONT" },
    });
    return { id: i.id, photo: p.id };
  };
  const ask = (photo: string, who = techA, d = dbA) => photoChangesService.request(d, who, { attachmentId: photo, reason: "Blurry" }, selfie());

  it("waits for an admin, then takes the old picture's place", async () => {
    const r = await record("COMPLETED");
    const change = await ask(r.photo);
    await expect(ask(r.photo)).rejects.toBeInstanceOf(ConflictError);
    expect(await photoChangesService.states(dbA, "INSTALLATION", r.id)).toEqual({ [r.photo]: { status: "PENDING", note: "" } });
    const row = (await photoChangesService.list(db, true)).find((x) => x.id === change.id)!;
    expect(row).toMatchObject({ label: "Before: Front", oldId: r.photo, reason: "Blurry" });
    // The record still has the old one.
    expect((await owner.attachment.findMany({ where: { entityId: r.id, deletedAt: null } })).map((x) => x.id)).toEqual([r.photo]);
    expect(await photoChangesService.canOpen(dbB, techB, row.newId)).toBe(false);
    expect(await photoChangesService.canOpen(dbA, techA, row.newId)).toBe(true);

    await expect(photoChangesService.decide(db, dispatcher, { id: change.id, approve: true, note: "" })).rejects.toBeInstanceOf(ForbiddenError);
    await photoChangesService.decide(db, admin, { id: change.id, approve: true, note: "" });
    expect(await owner.attachment.findMany({ where: { entityId: r.id, deletedAt: null }, select: { id: true, slot: true } })).toEqual([{ id: row.newId, slot: "FRONT" }]);
    await expect(photoChangesService.decide(db, admin, { id: change.id, approve: false, note: "too late" })).rejects.toBeInstanceOf(ConflictError);
    expect(await owner.notification.count({ where: { userId: techA.id, title: "Your picture change was approved" } })).toBe(1);
  });

  it("keeps the old picture when it is not approved, and lets the technician try again", async () => {
    const r = await record("COMPLETED");
    const change = await ask(r.photo);
    await photoChangesService.decide(db, admin, { id: change.id, approve: false, note: "Still blurry" });
    expect(await photoChangesService.states(dbA, "INSTALLATION", r.id)).toEqual({ [r.photo]: { status: "REJECTED", note: "Still blurry" } });
    expect((await owner.attachment.findUniqueOrThrow({ where: { id: r.photo } })).deletedAt).toBeNull();
    expect((await ask(r.photo)).status).toBe("PENDING");
  });

  it("is only for the technician's own finished records", async () => {
    await expect(ask((await record("ON_HOLD")).photo)).rejects.toBeInstanceOf(ConflictError);
    await expect(ask((await record("COMPLETED")).photo, techB, dbB)).rejects.toBeInstanceOf(NotFoundError);
  });
});
