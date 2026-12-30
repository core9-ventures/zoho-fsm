import "server-only";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";
import { isPortalAdmin } from "@/lib/ds/permissions";
import type { Turn } from "@/lib/photo";
import { photosService } from "@/modules/photos";
import { loadFleet, type Fleet } from "@/modules/ds/fleet";
import { categoryOfSlot } from "@/modules/ds/records/visit-photos";
import { OLD_PICTURE, oldPictureDay } from "./old-pictures.rules";

export type Picture = {
  id: string;
  fileName: string;
  category: string | null;
  /** ok = can be shown (one that is still waiting is straightened when it is opened). */
  state: "ok" | "missing" | "unreadable";
  /** Moved in from the old service portal. */
  old: boolean;
  /** Uploaded with a folder of old pictures: it hangs on the vehicle, and `visit.code` is empty. */
  folder: boolean;
  /** Changes when the picture is turned, so the browser fetches it again. */
  version: number;
  visit: { code: string; vid: string; plate: string; type: string; date: string | null; transporter: string; locked: boolean };
};

/** Every photo of the visits and vehicles this person may see, newest first. */
async function all(user: CurrentUser, fleet: Fleet): Promise<Picture[]> {
  const visits = new Map(
    fleet.fRecords.flatMap((r) => {
      const row = fleet.recordExtra.get(r.id);
      return row ? [[row.id, row] as const] : [];
    }),
  );
  const db = dbFor(user);
  const cars = new Map((await db.vehicle.findMany({ select: { id: true, code: true } })).map((v) => [v.id, v.code]));
  const rows = await db.attachment.findMany({
    where: { entityType: { in: ["RECORD", OLD_PICTURE] }, kind: "PHOTO" },
    select: {
      id: true,
      entityType: true,
      entityId: true,
      fileName: true,
      category: true,
      photoState: true,
      importedAt: true,
      updatedAt: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows
    .flatMap((a) => {
      const folder = a.entityType === OLD_PICTURE;
      const vid = folder ? cars.get(a.entityId) : undefined;
      const car = vid && fleet.vOk(vid) ? fleet.vmap[vid] : undefined;
      const r = folder ? undefined : visits.get(a.entityId);
      if (!r && !car) return [];
      return [
        {
          id: a.id,
          fileName: a.fileName,
          category: a.category?.trim() || null,
          state:
            a.photoState === "MISSING"
              ? ("missing" as const)
              : a.photoState === "UNREADABLE"
                ? ("unreadable" as const)
                : ("ok" as const),
          old: !!a.importedAt,
          folder,
          version: a.updatedAt.getTime(),
          visit: !r
            ? { code: "", vid: car!.id, plate: car!.plate, type: "Old picture", date: oldPictureDay(a.fileName), transporter: car!.transporter ?? "", locked: false }
            : {
            code: r.code,
            vid: r.vid ?? "",
            plate: r.plate || "No vehicle",
            type: r.type,
            date: r.date ? r.date.toISOString().slice(0, 10) : null,
            transporter: (r.vid && fleet.vmap[r.vid]?.transporter) || "",
            locked: r.locked,
          },
        },
      ];
    })
    .sort((a, b) => (b.visit.date ?? "").localeCompare(a.visit.date ?? "") || a.visit.code.localeCompare(b.visit.code));
}

/** The photo, when it belongs to a visit this person may see. */
async function mine(db: AppDb, user: CurrentUser, id: string) {
  const a = await db.attachment.findFirst({ where: { id, entityType: { in: ["RECORD", OLD_PICTURE] }, kind: "PHOTO" } });
  if (a?.entityType === OLD_PICTURE) {
    const v = await db.vehicle.findFirst({ where: { id: a.entityId }, select: { code: true, plate: true } });
    if (!v || !(await loadFleet(user)).vOk(v.code)) throw new NotFoundError("Picture", id);
    return { a, r: { locked: false }, label: `${v.plate} · Old picture` };
  }
  const r = a && (await db.serviceRecord.findFirst({ where: { id: a.entityId } }));
  if (!a || !r || !(await loadFleet(user)).vOk(r.vid)) throw new NotFoundError("Picture", id);
  return { a, r, label: `${r.plate ?? "No vehicle"} · ${r.type}` };
}

export const picturesService = {
  all,

  /** Turns the picture clockwise and keeps it that way. */
  async turn(db: AppDb, user: CurrentUser, id: string, turn: Exclude<Turn, 0>) {
    const { a, label } = await mine(db, user, id);
    const ready = await photosService.ready(a);
    const state = await photosService.turn(ready, turn);
    if (state === "MISSING") throw new BadRequestError("The file of this picture is not on the server.");
    if (state === "UNREADABLE") throw new BadRequestError("This picture could not be read.");
    await db.auditLog.create({
      data: {
        companyId: user.client.companyId,
        customerId: user.client.id,
        entityType: "Attachment",
        entityId: id,
        action: "Turned a picture",
        label,
        byName: user.fullName,
        userId: user.id,
      },
    });
  },

  /** Says what the picture shows (Before, After, Delivery challan…). On a locked visit only an admin may. */
  async label(db: AppDb, user: CurrentUser, id: string, category: string | null) {
    const { a, r, label } = await mine(db, user, id);
    if (r.locked && !isPortalAdmin(user)) throw new ForbiddenError("This visit is locked. Ask an admin to label it.");
    // Another label than the box it was taken for: it leaves that box.
    await withAuditNote({ action: "Labelled a picture", label, byName: user.fullName }, () =>
      db.attachment.update({ where: { id: a.id }, data: { category, ...(a.slot && categoryOfSlot(a.slot) !== category && { slot: null }) } }),
    );
  },
};
