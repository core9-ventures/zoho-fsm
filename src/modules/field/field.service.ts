import "server-only";
import { Prisma, type AppointmentStatus, type WorkOrderStatus } from "@prisma/client";
import type {
  AddPartInput,
  FieldAction,
  FieldJob,
  FieldJobDetail,
  FieldJobList,
  LiveTechnician,
  LocationBatchInput,
  LocationInput,
  PartOption,
  TransitionInput,
} from "./field.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { isCore9Email } from "@/lib/ds/client-access";
import { env } from "@/lib/ds/env";
import { formatIn, todayIn } from "@/lib/tz";
import { trackOf } from "@/modules/ds/records/records.track";
import { workOrdersService, type IssueInput, type PhotoSlotKey, type ServiceFormInput } from "@/modules/work-orders";

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

async function zoneOf(db: AppDb, companyId: string) {
  const c = await db.company.findFirst({ where: { id: companyId }, select: { timeZone: true } });
  return c?.timeZone ?? "UTC";
}

/** A technician can only touch work orders that have (or had) a visit assigned to them. */
/**
 * The visit of this job that belongs to the technician, or an error. With `forChange` the error says why a queued
 * change cannot be applied (cancelled, given to someone else, deleted, ...); a plain read says only "not found", so
 * nothing about a job that is not theirs is revealed.
 */
export async function assertMine(db: AppDb, actor: CurrentUser, workOrderId: string, forChange = false) {
  const a = await db.appointment.findFirst({
    where: { workOrderId, technicianId: actor.id, status: { not: "CANCELLED" } },
    orderBy: { scheduledStart: "desc" },
    select: { id: true, status: true, scheduledStart: true, scheduledEnd: true },
  });
  if (!a) throw forChange ? await whyNotMine(db, workOrderId) : new NotFoundError("Job", workOrderId);
  // A job the office deleted keeps its visit row; the soft delete hides only the job itself.
  if (!(await db.workOrder.findFirst({ where: { id: workOrderId }, select: { id: true } })))
    throw new NotFoundError("Job", workOrderId, forChange ? "JOB_DELETED" : "NOT_FOUND");
  return a;
}

/**
 * The technician's change cannot be applied because the job is no longer theirs to work on. The phone shows the
 * reason in plain words (it may have been queued hours ago, while the office changed the job).
 */
async function whyNotMine(db: AppDb, workOrderId: string) {
  const wo = await db.workOrder.findFirst({ where: { id: workOrderId }, select: { number: true, status: true } });
  if (!wo) return new NotFoundError("Job", workOrderId, "JOB_DELETED");
  if (wo.status === "CANCELLED") return new ConflictError(`${wo.number} was cancelled by the office.`, undefined, "JOB_CANCELLED");
  const other = await db.appointment.findFirst({
    where: { workOrderId, status: { not: "CANCELLED" } },
    select: { id: true },
  });
  if (other) return new ConflictError(`${wo.number} was given to another technician.`, undefined, "JOB_REASSIGNED");
  return new ConflictError(`${wo.number} is no longer scheduled for you.`, undefined, "JOB_UNSCHEDULED");
}

const toDec = (n: number | null | undefined) => (n == null ? null : new Prisma.Decimal(n.toFixed(6)));
const toDec2 = (n: number | null | undefined) => (n == null ? null : new Prisma.Decimal(n.toFixed(2)));

const ACTIONS_FOR: Partial<Record<WorkOrderStatus, FieldAction[]>> = {
  SCHEDULED: ["on-my-way", "start"],
  DISPATCHED: ["start"],
  IN_PROGRESS: ["complete", "hold"],
  ON_HOLD: ["resume"],
};

async function openTimeSheet(db: AppDb, actor: CurrentUser, appointmentId: string, loc?: LocationInput | null) {
  const open = await db.timeSheet.findFirst({ where: { appointmentId, checkOutAt: null }, select: { id: true } });
  if (open) return;
  await db.timeSheet.create({
    data: {
      companyId: companyOf(actor),
      appointmentId,
      technicianId: actor.id,
      checkInAt: new Date(),
      checkInLat: toDec(loc?.latitude),
      checkInLng: toDec(loc?.longitude),
    },
  });
}

async function closeTimeSheet(db: AppDb, appointmentId: string, loc?: LocationInput | null) {
  const open = await db.timeSheet.findFirst({
    where: { appointmentId, checkOutAt: null },
    select: { id: true, checkInAt: true },
  });
  if (!open) return;
  const now = new Date();
  await db.timeSheet.update({
    where: { id: open.id },
    data: {
      checkOutAt: now,
      checkOutLat: toDec(loc?.latitude),
      checkOutLng: toDec(loc?.longitude),
      durationMinutes: Math.max(0, Math.round((now.getTime() - open.checkInAt.getTime()) / 60_000)),
    },
  });
}

export const fieldService = {
  /** The signed-in technician's visits: open ones plus their history of the last 30 days. */
  async myJobs(db: AppDb, actor: CurrentUser): Promise<FieldJobList> {
    const tz = await zoneOf(db, companyOf(actor));
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const rows = await db.appointment.findMany({
      where: { technicianId: actor.id, status: { not: "CANCELLED" }, scheduledEnd: { gt: since } },
      orderBy: { scheduledStart: "asc" },
      take: 200,
      select: {
        status: true,
        scheduledStart: true,
        scheduledEnd: true,
        workOrder: {
          select: {
            id: true,
            number: true,
            title: true,
            status: true,
            priority: true,
            customer: { select: { name: true, phone: true } },
            address: { select: { label: true, addressLine: true } },
            asset: { select: { name: true } },
          },
        },
      },
    });
    const jobs: FieldJob[] = rows.map((a) => {
      const w = a.workOrder;
      return {
        workOrderId: w.id,
        number: w.number,
        title: w.title,
        status: w.status,
        visitStatus: a.status,
        priority: w.priority,
        customerName: w.customer.name,
        customerPhone: w.customer.phone,
        siteLabel: w.address
          ? w.address.label
            ? `${w.address.label} — ${w.address.addressLine}`
            : w.address.addressLine
          : null,
        assetName: w.asset?.name ?? null,
        day: formatIn(a.scheduledStart, tz, "yyyy-MM-dd"),
        startTime: formatIn(a.scheduledStart, tz, "HH:mm"),
        endTime: formatIn(a.scheduledEnd, tz, "HH:mm"),
      };
    });
    return { today: todayIn(tz), timeZone: tz, jobs };
  },

  async job(db: AppDb, actor: CurrentUser, workOrderId: string): Promise<FieldJobDetail> {
    const visit = await assertMine(db, actor, workOrderId);
    const tz = await zoneOf(db, companyOf(actor));
    const wo = await workOrdersService.get(db, actor, workOrderId);
    const sheet = await db.timeSheet.findFirst({
      where: { appointmentId: visit.id, checkOutAt: null },
      select: { checkInAt: true },
    });
    const a = wo.address;
    return {
      id: wo.id,
      number: wo.number,
      title: wo.title,
      description: wo.description,
      status: wo.status,
      priority: wo.priority,
      customer: { name: wo.customerName, phone: wo.customerPhone },
      address: a ? { label: a.label, fullAddress: a.fullAddress, latitude: a.latitude, longitude: a.longitude } : null,
      assetName: wo.assetName,
      visit: {
        day: formatIn(visit.scheduledStart, tz, "yyyy-MM-dd"),
        startTime: formatIn(visit.scheduledStart, tz, "HH:mm"),
        endTime: formatIn(visit.scheduledEnd, tz, "HH:mm"),
        status: visit.status,
      },
      actions: ACTIONS_FOR[wo.status] ?? [],
      checkedInAt: sheet?.checkInAt.toISOString() ?? null,
      checklist: wo.checklist.map((c) => ({ id: c.id, text: c.text, isDone: c.isDone })),
      // Prices stay with the office; technicians only see what was used.
      parts: wo.lines.map((l) => ({ id: l.id, description: l.description, qty: l.qty })),
      notes: wo.notes
        .filter((n) => !n.isInternal || n.authorId === actor.id)
        .map((n) => ({
          id: n.id,
          text: n.text,
          author: n.author,
          createdAt: n.createdAt,
          mine: n.authorId === actor.id,
        })),
      hasTempSensor: wo.hasTempSensor,
      evidence: wo.evidence,
      issues: wo.issues,
      voiceNotes: wo.voiceNotes,
      serviceForm: wo.serviceForm,
      formContext: wo.formContext,
      meId: actor.id,
      photos: wo.attachments
        .filter((f) => f.kind === "PHOTO" || f.kind === "SIGNATURE")
        .map((f) => ({ id: f.id, fileName: f.fileName, kind: f.kind, authorId: f.authorId })),
      requireSignature: wo.requireSignatureOnComplete,
      hasSignature: wo.attachments.some((f) => f.kind === "SIGNATURE"),
      closed: wo.status === "COMPLETED" || wo.status === "CLOSED" || wo.status === "CANCELLED",
    };
  },

  /** Move the job along: on my way, start, hold, resume, complete. The state machine still applies. */
  async transition(db: AppDb, actor: CurrentUser, workOrderId: string, input: TransitionInput) {
    const visit = await assertMine(db, actor, workOrderId, true);
    const wo = await db.workOrder.findFirst({ where: { id: workOrderId }, select: { status: true, number: true } });
    if (!wo) throw new NotFoundError("Job", workOrderId);
    const allowed = ACTIONS_FOR[wo.status] ?? [];
    if (!allowed.includes(input.action)) {
      const now = wo.status.toLowerCase().replace("_", " ");
      const code = wo.status === "COMPLETED" || wo.status === "CLOSED" ? "JOB_ALREADY_COMPLETED" : "JOB_STATUS_CHANGED";
      throw new ConflictError(`${wo.number} is ${now}; you cannot do that now.`, undefined, code);
    }
    const move = (status: WorkOrderStatus, reason = "") =>
      workOrdersService.changeStatus(db, actor, workOrderId, { status, reason });

    switch (input.action) {
      case "on-my-way":
        await move("DISPATCHED");
        break;
      case "start":
        if (wo.status === "SCHEDULED") await move("DISPATCHED");
        await move("IN_PROGRESS");
        await openTimeSheet(db, actor, visit.id, input.location);
        break;
      case "resume":
        await move("IN_PROGRESS");
        await openTimeSheet(db, actor, visit.id, input.location);
        break;
      case "hold":
        await move("ON_HOLD", input.reason ?? "");
        await closeTimeSheet(db, visit.id, input.location);
        break;
      case "complete":
        await move("COMPLETED");
        await closeTimeSheet(db, visit.id, input.location);
        break;
    }
    return this.job(db, actor, workOrderId);
  },

  async setChecklist(db: AppDb, actor: CurrentUser, workOrderId: string, itemId: string, isDone: boolean) {
    await assertMine(db, actor, workOrderId, true);
    await workOrdersService.setChecklistItem(db, actor, workOrderId, itemId, isDone);
  },

  async addNote(db: AppDb, actor: CurrentUser, workOrderId: string, text: string) {
    await assertMine(db, actor, workOrderId, true);
    await workOrdersService.addNote(db, actor, workOrderId, { text, isInternal: false });
  },

  async uploadFile(
    db: AppDb,
    actor: CurrentUser,
    workOrderId: string,
    file: File,
    opts: { signature?: boolean; phase?: "BEFORE" | "AFTER"; issueId?: string; slot?: PhotoSlotKey } = {},
  ) {
    await assertMine(db, actor, workOrderId, true);
    return workOrdersService.addAttachment(db, actor, workOrderId, file, {
      kind: opts.signature ? "SIGNATURE" : undefined,
      phase: opts.phase,
      issueId: opts.issueId,
      slot: opts.slot,
    });
  },

  /** A technician may take back only their own before/after proof and voice notes, and only while the job is open. */
  async removeFile(db: AppDb, actor: CurrentUser, workOrderId: string, attachmentId: string) {
    await assertMine(db, actor, workOrderId, true);
    const f = await db.attachment.findFirst({
      where: { id: attachmentId, entityType: "WORK_ORDER", entityId: workOrderId },
      select: { createdById: true, phase: true, kind: true },
    });
    // Only their own before/after proof, other photos and voice notes; never documents or the signature.
    if (!f || (f.phase === null && f.kind !== "AUDIO" && f.kind !== "PHOTO") || f.createdById !== actor.id)
      throw new NotFoundError("File", attachmentId);
    await workOrdersService.removeAttachment(db, workOrderId, attachmentId);
  },

  async saveServiceForm(db: AppDb, actor: CurrentUser, workOrderId: string, input: ServiceFormInput) {
    await assertMine(db, actor, workOrderId, true);
    await workOrdersService.saveServiceForm(db, actor, workOrderId, input);
  },

  async setTempSensor(db: AppDb, actor: CurrentUser, workOrderId: string, on: boolean) {
    await assertMine(db, actor, workOrderId, true);
    await workOrdersService.setTempSensor(db, workOrderId, on);
  },

  async addIssue(db: AppDb, actor: CurrentUser, workOrderId: string, input: IssueInput) {
    await assertMine(db, actor, workOrderId, true);
    return workOrdersService.addIssue(db, actor, workOrderId, input);
  },

  async updateIssue(db: AppDb, actor: CurrentUser, workOrderId: string, issueId: string, input: IssueInput) {
    await assertMine(db, actor, workOrderId, true);
    await workOrdersService.updateIssue(db, workOrderId, issueId, input);
  },

  async removeIssue(db: AppDb, actor: CurrentUser, workOrderId: string, issueId: string) {
    await assertMine(db, actor, workOrderId, true);
    await workOrdersService.removeIssue(db, workOrderId, issueId);
  },

  /** Parts the technician can pick: active catalog parts (no prices exposed). */
  async partOptions(db: AppDb): Promise<PartOption[]> {
    const rows = await db.serviceItem.findMany({
      where: { type: "PART", isActive: true },
      orderBy: { name: "asc" },
      take: 500,
      select: { id: true, name: true, sku: true },
    });
    return rows;
  },

  /** "Parts used": the price and tax come from the catalog, never from the technician. */
  async addPart(db: AppDb, actor: CurrentUser, workOrderId: string, input: AddPartInput) {
    await assertMine(db, actor, workOrderId, true);
    const item = await db.serviceItem.findFirst({
      where: { id: input.serviceItemId, type: "PART", isActive: true },
      select: { id: true, name: true, unitPrice: true, taxPercent: true },
    });
    if (!item)
      throw new BadRequestError("That part was not found.", { serviceItemId: ["Choose a part from the list."] });
    await workOrdersService.addLine(db, actor, workOrderId, {
      serviceItemId: item.id,
      description: item.name,
      qty: input.qty,
      unitPrice: Number(item.unitPrice),
      taxPercent: Number(item.taxPercent),
    });
  },

  /** One GPS reading. Stored as history; the live map shows the latest per technician. */
  async recordLocation(db: AppDb, actor: CurrentUser, loc: LocationInput) {
    await db.technicianLocation.create({
      data: {
        companyId: companyOf(actor),
        technicianId: actor.id,
        latitude: toDec(loc.latitude)!,
        longitude: toDec(loc.longitude)!,
        accuracy: toDec2(loc.accuracy),
        speed: toDec2(loc.speed),
        heading: toDec2(loc.heading),
        recordedAt: new Date(),
      },
    });
  },

  /**
   * Readings the phone collected without a signal. Each keeps the time it was taken (a time in the future is
   * moved to now, one older than a week is dropped), so the history and the live map stay truthful.
   */
  async recordLocations(db: AppDb, actor: CurrentUser, input: LocationBatchInput) {
    const now = Date.now();
    const oldest = now - 7 * 24 * 3600_000;
    const rows = input.points
      .map((p) => ({ p, at: Math.min(Date.parse(p.recordedAt), now) }))
      .filter(({ at }) => at >= oldest)
      .map(({ p, at }) => ({
        companyId: companyOf(actor),
        technicianId: actor.id,
        latitude: toDec(p.latitude)!,
        longitude: toDec(p.longitude)!,
        accuracy: toDec2(p.accuracy),
        speed: toDec2(p.speed),
        heading: toDec2(p.heading),
        recordedAt: new Date(at),
      }));
    if (rows.length > 0) await db.technicianLocation.createMany({ data: rows });
    return { saved: rows.length, skipped: input.points.length - rows.length };
  },

  /**
   * Every active technician with their latest position (last 24 h) and current job: those of the technician app, and
   * Core9's own technicians of the DriveSense service. A client's own people are never followed.
   */
  async live(db: AppDb, actor: CurrentUser): Promise<LiveTechnician[]> {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [people, points, visits, records] = await Promise.all([
      db.user.findMany({
        where: { role: { in: ["TECHNICIAN", "STANDARD_USER"] }, isActive: true },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true, email: true, role: true, technicianProfile: { select: { color: true } } },
      }),
      db.technicianLocation.findMany({
        where: { recordedAt: { gte: since } },
        orderBy: { recordedAt: "desc" },
        distinct: ["technicianId"],
        select: { technicianId: true, latitude: true, longitude: true, accuracy: true, recordedAt: true },
      }),
      db.appointment.findMany({
        where: { status: { in: ["EN_ROUTE", "ON_SITE"] as AppointmentStatus[] } },
        select: {
          technicianId: true,
          status: true,
          workOrder: { select: { number: true, title: true, customer: { select: { name: true } } } },
        },
      }),
      // This table belongs to the DriveSense side, so the company is named here.
      db.serviceRecord.findMany({
        where: { companyId: companyOf(actor), deletedAt: null, archived: false, status: "In progress", submittedAt: null, updatedAt: { gte: since } },
        orderBy: { updatedAt: "desc" },
        select: { type: true, plate: true, extra: true, customer: { select: { name: true } } },
      }),
    ]);
    const techs = people.filter((t) => t.role === "TECHNICIAN" || isCore9Email(t.email, env.CORE9_DOMAINS));
    return techs.map((t) => {
      const r = records.find((x) => trackOf(x.extra).start?.byId === t.id);
      const p = points.find((x) => x.technicianId === t.id);
      const v = visits.find((x) => x.technicianId === t.id);
      return {
        id: t.id,
        name: t.fullName,
        color: t.technicianProfile?.color ?? "#3b82f6",
        location: p
          ? {
              latitude: Number(p.latitude),
              longitude: Number(p.longitude),
              recordedAt: p.recordedAt.toISOString(),
              accuracy: p.accuracy == null ? null : Number(p.accuracy),
            }
          : null,
        job: v
          ? {
              number: v.workOrder.number,
              title: v.workOrder.title,
              customerName: v.workOrder.customer.name,
              status: v.status,
            }
          : r
            ? { number: r.plate ?? "", title: r.type, customerName: r.customer.name, status: "ON_SITE" as const }
            : null,
      };
    });
  },
};
