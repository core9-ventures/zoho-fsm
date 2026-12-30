import "server-only";
import type { CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError } from "@/lib/ds/errors";
import { can, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { deleteStoredFile, safeFileName, saveFile } from "@/lib/ds/storage";
import { loadFleet, type Fleet } from "@/modules/ds/fleet";
import { OLD_PICTURE, pictureType, plateKeys, readOldPicture } from "./old-pictures.rules";

/** Core9's office only: a client cannot add old proof. */
export const canUploadOldPictures = (u: CurrentUser) => u.core9 && can(u, "pics") && canWriteRecords(u) && !fieldHidden(u, "pics");

const vehiclesOf = (fleet: Fleet) => plateKeys(Object.values(fleet.vmap).filter((v) => fleet.vOk(v.id)).map((v) => ({ id: v.id, plate: v.plate })));

export type OldPicturePlan = {
  /** Rows in the order of the paths. `ready` ones can be sent. */
  rows: { ready: boolean; plate: string; category: string | null; why: string }[];
};

export const oldPicturesService = {
  /** Reads only the names, before anything is sent: which vehicle, which label, and what cannot be used. */
  async plan(db: AppDb, user: CurrentUser, paths: string[]): Promise<OldPicturePlan> {
    const fleet = await loadFleet(user);
    const known = vehiclesOf(fleet);
    const read = paths.map((p) => readOldPicture(p, known));
    const cars = new Map(
      (await db.vehicle.findMany({ where: { code: { in: [...new Set(read.flatMap((r) => r.vid ?? []))] } }, select: { id: true, code: true } })).map((v) => [v.code, v.id]),
    );
    const there = new Set(
      (await db.attachment.findMany({ where: { entityType: OLD_PICTURE, entityId: { in: [...cars.values()] } }, select: { entityId: true, fileName: true } })).map((a) => `${a.entityId}|${stem(a.fileName)}`),
    );
    const rows = read.map((r, i) => {
      const plate = r.vid ? fleet.vmap[r.vid].plate : "";
      const row = (ready: boolean, why = "") => ({ ready, plate, category: r.category, why });
      if (!pictureType(paths[i])) return row(false, "Not a picture");
      if (!r.vid) return row(false, "No vehicle of this client in the folder or file name");
      const id = `${cars.get(r.vid)}|${stem(safeFileName(r.name))}`;
      if (there.has(id)) return row(false, "Already uploaded");
      there.add(id);
      return row(true);
    });
    return { rows };
  },

  /** Stores one picture on its vehicle. The names are read again here: the browser's own answer is never trusted. */
  async add(db: AppDb, user: CurrentUser, path: string, file: File) {
    const type = pictureType(path);
    if (!type) throw new BadRequestError("This is not a picture.");
    const fleet = await loadFleet(user);
    const r = readOldPicture(path, vehiclesOf(fleet));
    if (!r.vid) throw new BadRequestError("No vehicle of this client in the folder or file name.");
    const car = await db.vehicle.findFirst({ where: { code: r.vid }, select: { id: true, plate: true } });
    if (!car) throw new BadRequestError("This vehicle is no longer in the fleet.");
    const name = safeFileName(r.name);
    const same = await db.attachment.findMany({ where: { entityType: OLD_PICTURE, entityId: car.id }, select: { fileName: true } });
    if (same.some((a) => stem(a.fileName) === stem(name))) return { stored: false };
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
            category: r.category,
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

/** Turning a picture can change its ending to .jpg, so the ending does not count. */
const stem = (name: string) => name.replace(/\.[^.]+$/, "").toLowerCase();
