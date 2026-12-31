import "server-only";
import type { CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError } from "@/lib/ds/errors";
import { can, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { exifDay } from "@/lib/ds/exif";
import { deleteStoredFile, safeFileName, saveFile } from "@/lib/ds/storage";
import { loadFleet, type Fleet } from "@/modules/ds/fleet";
import { OLD_PICTURE, pictureType, plateKeys, readOldPicture } from "./old-pictures.rules";

/** Core9's office only: a client cannot add old proof. */
export const canUploadOldPictures = (u: CurrentUser) => u.core9 && can(u, "pics") && canWriteRecords(u) && !fieldHidden(u, "pics");

const vehiclesOf = (fleet: Fleet) => plateKeys(Object.values(fleet.vmap).filter((v) => fleet.vOk(v.id)).map((v) => ({ id: v.id, plate: v.plate })));

export type OldPicturePlan = {
  /** Rows in the order of the files. `ready` ones can be sent; one without a `vid` needs a person to say the vehicle. */
  rows: { ready: boolean; vid: string; plate: string; category: string | null; date: string | null; why: string }[];
};

export const oldPicturesService = {
  /**
   * Reads only the names, before anything is sent: which vehicle, which label, and what cannot be used. `page`: the
   * vehicle whose page they were dropped on, for names that say nothing.
   */
  async plan(db: AppDb, user: CurrentUser, files: { path: string; size: number }[], page?: string): Promise<OldPicturePlan> {
    const fleet = await loadFleet(user);
    const known = vehiclesOf(fleet);
    if (page && !(fleet.vmap[page] && fleet.vOk(page))) throw new BadRequestError("This vehicle is no longer in the fleet.");
    const read = files.map((f) => {
      const r = readOldPicture(f.path, known, { size: f.size });
      return r.vid || !page ? r : readOldPicture(f.path, known, { size: f.size, vid: page });
    });
    const cars = new Map(
      (await db.vehicle.findMany({ where: { code: { in: [...new Set(read.flatMap((r) => r.vid ?? []))] } }, select: { id: true, code: true } })).map((v) => [v.code, v.id]),
    );
    const there = new Set(
      (await db.attachment.findMany({ where: { entityType: OLD_PICTURE, entityId: { in: [...cars.values()] } }, select: { entityId: true, fileName: true } })).map((a) => `${a.entityId}|${sameAs(a.fileName)}`),
    );
    const rows = read.map((r, i) => {
      const plate = r.vid ? fleet.vmap[r.vid].plate : "";
      const row = (ready: boolean, why = "") => ({ ready, vid: r.vid ?? "", plate, category: r.category, date: r.date, why });
      if (!pictureType(files[i].path)) return row(false, "Not a picture");
      if (!r.vid) return row(false, "No vehicle in the name");
      const id = `${cars.get(r.vid)}|${sameAs(safeFileName(r.name))}`;
      if (there.has(id)) return row(false, "Already uploaded");
      there.add(id);
      return row(true);
    });
    return { rows };
  },

  /**
   * Stores one picture on its vehicle. The names are read again here: the browser's own answer is never trusted.
   * `pick`: the vehicle a person chose, and the label for a picture whose name gives none.
   */
  async add(db: AppDb, user: CurrentUser, path: string, file: File, pick: { vid?: string; category?: string } = {}) {
    const type = pictureType(path);
    if (!type) throw new BadRequestError("This is not a picture.");
    const fleet = await loadFleet(user);
    if (pick.vid && !(fleet.vmap[pick.vid] && fleet.vOk(pick.vid))) throw new BadRequestError("This vehicle is no longer in the fleet.");
    const r = readOldPicture(path, vehiclesOf(fleet), { vid: pick.vid, size: file.size });
    if (!r.vid) throw new BadRequestError("No vehicle of this client in the folder or file name.");
    const car = await db.vehicle.findFirst({ where: { code: r.vid }, select: { id: true, plate: true } });
    if (!car) throw new BadRequestError("This vehicle is no longer in the fleet.");
    // No day in the names: the camera's own day.
    const taken = r.date || type !== "image/jpeg" ? null : exifDay(new Uint8Array(await file.arrayBuffer()));
    const name = safeFileName(taken ? `${taken}${TAKEN}${r.name}` : r.name);
    const same = await db.attachment.findMany({ where: { entityType: OLD_PICTURE, entityId: car.id }, select: { fileName: true } });
    if (same.some((a) => sameAs(a.fileName) === sameAs(name))) return { stored: false };
    const stored = await saveFile(user.client.companyId, new File([file], name, { type }), { compress: true });
    try {
      await withAuditNote({ action: "Uploaded an old picture", label: car.plate, byName: user.fullName }, () =>
        db.attachment.create({
          data: {
            companyId: user.client.companyId,
            customerId: user.client.id,
            entityType: OLD_PICTURE,
            entityId: car.id,
            fileName: name,
            storageKey: stored.key,
            thumbKey: stored.thumbKey ?? null,
            contentType: stored.contentType,
            sizeBytes: stored.size,
            kind: "PHOTO",
            category: r.category ?? pick.category ?? null,
          },
        }),
      );
    } catch (err) {
      await deleteStoredFile(stored.key);
      if (stored.thumbKey) await deleteStoredFile(stored.thumbKey);
      throw err;
    }
    return { stored: true };
  },
};

const TAKEN = " taken ";
/** What makes two pictures of one vehicle the same: turning one can change its ending, and the camera's day is added only when it is stored. */
const sameAs = (name: string) => name.replace(/\.[^.]+$/, "").replace(/^\d{4}-\d\d-\d\d taken /, "").toLowerCase();
