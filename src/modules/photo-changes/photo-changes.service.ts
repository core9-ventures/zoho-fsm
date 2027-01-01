import "server-only";
import { Prisma } from "@prisma/client";
import { PHOTO_CHANGE, type ChangeStates, type ChangeStatus, type PhotoChangeRow } from "./photo-changes.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { isTopAdmin } from "@/lib/roles";
import { baseType, deleteStoredFile, nameForType, safeFileName, saveFile } from "@/lib/storage";
import { assertMine } from "@/modules/field";
import { installationsService, installationSlotLabel } from "@/modules/installations";
import { PHASE_LABEL, PHOTO_SLOTS, TEMP_SLOTS } from "@/modules/work-orders";

const LIST = "/installations/photo-changes";
const FINISHED = ["COMPLETED", "CLOSED"];

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

type Record_ = { type: string; id: string };

/**
 * The technician's own finished record. While a record is still open they change its pictures directly, so a request is
 * refused there and says so.
 */
async function finishedMine(db: AppDb, actor: CurrentUser, r: Record_) {
  if (r.type === "INSTALLATION") {
    if (!(await installationsService.canOpen(db, actor, r.id))) throw new NotFoundError("Picture", r.id);
    const row = await db.installation.findFirst({ where: { id: r.id }, select: { status: true, vehicleNo: true } });
    if (row?.status === "ON_HOLD") throw new ConflictError("This record is on hold: open it and change the picture there.");
    return row!.vehicleNo;
  }
  if (r.type !== "WORK_ORDER") throw new NotFoundError("Picture", r.id);
  await assertMine(db, actor, r.id);
  const job = await db.workOrder.findFirst({ where: { id: r.id }, select: { status: true, number: true } });
  if (job?.status === "CANCELLED") throw new ConflictError(`${job.number} was cancelled.`);
  if (!job || !FINISHED.includes(job.status)) throw new ConflictError("This job is still open: change the picture there.");
  return job.number;
}

/** Which picture it is: "Before: Front", "After: Odo Meter View", or an unlabeled one. */
function labelOf(type: string, p?: { slot: string | null; phase: "BEFORE" | "AFTER" | null }) {
  if (type === "INSTALLATION") return p?.slot ? installationSlotLabel(p.slot) : "Other photo";
  const slot = [...PHOTO_SLOTS, ...TEMP_SLOTS].find((s) => s.key === p?.slot)?.label ?? "Other photo";
  return p?.phase ? `${PHASE_LABEL[p.phase]}: ${slot}` : slot;
}

const waiting = () => new ConflictError("A change of this picture is already waiting for approval.");

export const photoChangesService = {
  /** The technician sends a new picture and why. Nothing on the record changes until an admin approves it. */
  async request(db: AppDb, actor: CurrentUser, input: { attachmentId: string; reason: string }, file: File) {
    const companyId = companyOf(actor);
    const old = await db.attachment.findFirst({ where: { id: input.attachmentId, kind: "PHOTO" } });
    if (!old) throw new NotFoundError("Picture", input.attachmentId);
    const title = await finishedMine(db, actor, { type: old.entityType, id: old.entityId });
    if (!baseType(file.type).startsWith("image/")) throw new BadRequestError("Use a photo.", { file: ["Use a photo."] });
    if (await db.photoChange.findFirst({ where: { attachmentId: old.id, status: "PENDING" }, select: { id: true } })) throw waiting();
    const stored = await saveFile(companyId, file, { compress: true });
    try {
      return await db.$withTx(async () => {
        const photo = await db.attachment.create({
          data: {
            companyId,
            entityType: PHOTO_CHANGE,
            entityId: old.id,
            fileName: nameForType(safeFileName(file.name), stored.contentType),
            storageKey: stored.key,
            thumbKey: stored.thumbKey ?? null,
            contentType: stored.contentType,
            sizeBytes: stored.size,
            kind: "PHOTO",
          },
          select: { id: true },
        });
        const change = await db.photoChange.create({
          data: {
            companyId,
            entityType: old.entityType,
            entityId: old.entityId,
            attachmentId: old.id,
            newAttachmentId: photo.id,
            reason: input.reason,
            requestedById: actor.id,
            requestedBy: actor.fullName,
          },
          select: { id: true, status: true },
        });
        const admins = await db.user.findMany({ where: { role: "ADMIN", customRoleId: null, isActive: true }, select: { id: true } });
        if (admins.length)
          await db.notification.createMany({
            data: admins.map((u) => ({ companyId, userId: u.id, title: `Picture change to approve: ${title}`, body: `${actor.fullName}: ${input.reason}`, link: LIST })),
          });
        return change;
      });
    } catch (e) {
      await deleteStoredFile(stored.key);
      if (stored.thumbKey) await deleteStoredFile(stored.thumbKey);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw waiting();
      throw e;
    }
  },

  /** Approve: the new picture takes the old one's place. Refuse: the record stays as it was. Super admins only. */
  async decide(db: AppDb, actor: CurrentUser, input: { id: string; approve: boolean; note: string }) {
    if (!isTopAdmin(actor)) throw new ForbiddenError("Only an admin can approve a picture change.");
    await db.$withTx(async () => {
      const change = await db.photoChange.findFirst({ where: { id: input.id } });
      if (!change) throw new NotFoundError("Picture change", input.id);
      const status: ChangeStatus = input.approve ? "APPROVED" : "REJECTED";
      // Only the first of two admins counts.
      const { count } = await db.photoChange.updateMany({
        where: { id: change.id, status: "PENDING" },
        data: { status, note: input.note || null, decidedBy: actor.fullName, decidedAt: new Date() },
      });
      if (!count) throw new ConflictError("This change was already decided.");
      if (input.approve) {
        const old = await db.attachment.findFirst({ where: { id: change.attachmentId } });
        if (!old) throw new ConflictError("The picture is no longer on the record, so there is nothing to replace. Refuse this change.");
        await db.attachment.update({
          where: { id: change.newAttachmentId },
          data: {
            entityType: old.entityType,
            entityId: old.entityId,
            phase: old.phase,
            slot: old.slot,
            issueId: old.issueId,
            customerId: old.customerId,
            category: old.category,
            // The same place in the list as the picture it replaces.
            createdAt: old.createdAt,
          },
        });
        await db.attachment.delete({ where: { id: old.id } });
      }
      await db.notification.createMany({
        data: [
          {
            companyId: change.companyId,
            userId: change.requestedById,
            title: input.approve ? "Your picture change was approved" : "Your picture change was not approved",
            body: input.note || null,
            link: change.entityType === "INSTALLATION" ? `/my-installations/${change.entityId}` : `/my-jobs/${change.entityId}`,
          },
        ],
      });
    });
  },

  /** What to show on the pictures of one record: still waiting, or refused last time. */
  async states(db: AppDb, type: "INSTALLATION" | "WORK_ORDER", id: string): Promise<ChangeStates> {
    const rows = await db.photoChange.findMany({ where: { entityType: type, entityId: id }, orderBy: { createdAt: "asc" }, select: { attachmentId: true, status: true, note: true } });
    const out: ChangeStates = {};
    for (const r of rows) if (r.status !== "APPROVED") out[r.attachmentId] = { status: r.status as "PENDING" | "REJECTED", note: r.note ?? "" };
    return out;
  },

  waiting: async (db: AppDb, record?: { type: "INSTALLATION" | "WORK_ORDER"; id: string }) =>
    !record && db.$dbContext().customers
      ? (await photoChangesService.list(db, true)).length
      : db.photoChange.count({ where: { status: "PENDING", ...(record ? { entityType: record.type, entityId: record.id } : {}) } }),

  /** The approval list: what waits (oldest first), or the last hundred decisions. */
  async list(db: AppDb, waitingOnly: boolean): Promise<PhotoChangeRow[]> {
    const rows = await db.photoChange.findMany({
      where: { status: waitingOnly ? "PENDING" : { not: "PENDING" } },
      orderBy: waitingOnly ? { createdAt: "asc" } : { decidedAt: "desc" },
      take: 100,
    });
    const idsOf = (type: string) => rows.filter((r) => r.entityType === type).map((r) => r.entityId);
    const [installs, jobs, photos] = await Promise.all([
      db.installation.findMany({ where: { id: { in: idsOf("INSTALLATION") } }, select: { id: true, vehicleNo: true, customer: { select: { name: true } } } }),
      db.workOrder.findMany({ where: { id: { in: idsOf("WORK_ORDER") } }, select: { id: true, number: true, title: true, customer: { select: { name: true } } } }),
      // The approved picture carries the label now; the replaced one is hidden.
      db.attachment.findMany({ where: { id: { in: rows.flatMap((r) => [r.attachmentId, r.newAttachmentId]) } }, select: { id: true, slot: true, phase: true } }),
    ]);
    // With a client open, a record of another client was not read above.
    const ours = db.$dbContext().customers ? rows.filter((r) => [...installs, ...jobs].some((x) => x.id === r.entityId)) : rows;
    return ours.map((r) => {
      const i = installs.find((x) => x.id === r.entityId);
      const j = jobs.find((x) => x.id === r.entityId);
      const p = photos.find((x) => x.id === (r.status === "APPROVED" ? r.newAttachmentId : r.attachmentId));
      return {
        id: r.id,
        status: r.status as ChangeStatus,
        reason: r.reason,
        note: r.note ?? "",
        requestedBy: r.requestedBy,
        requestedAt: r.createdAt.toISOString(),
        decidedBy: r.decidedBy ?? "",
        decidedAt: r.decidedAt?.toISOString() ?? null,
        record: i
          ? { title: i.vehicleNo, note: i.customer?.name ?? "", href: `/installations/${i.id}` }
          : j
            ? { title: `${j.number} ${j.title}`, note: j.customer.name, href: `/work-orders/${j.id}` }
            : null,
        label: labelOf(r.entityType, p),
        oldId: r.attachmentId,
        newId: r.newAttachmentId,
      };
    });
  },

  /** May this user open the picture that waits? The technician who sent it, and the office. */
  async canOpen(db: AppDb, actor: CurrentUser, attachmentId: string) {
    if (actor.role !== "TECHNICIAN") return actor.role === "ADMIN" || actor.role === "DISPATCHER";
    return !!(await db.photoChange.findFirst({ where: { newAttachmentId: attachmentId, requestedById: actor.id }, select: { id: true } }));
  },
};
