import "server-only";
import { systemDb, withAuditNote } from "@/lib/ds/db";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { Turn } from "@/lib/photo";
import { preparePhoto, type PhotoState, type SavePhoto, type StoredPhoto } from "./photos.prepare";

const select = { id: true, fileName: true, storageKey: true, thumbKey: true } as const;
const system = () => systemDb("photos-prepare");
/** Bookkeeping of the file, not a change somebody made: it stays out of the Activity log. */
const save: SavePhoto = async (id, fromKey, change) => {
  const done = await withAuditNote({ skip: true }, () =>
    system().attachment.updateMany({ where: { id, storageKey: fromKey }, data: change }),
  );
  return done.count === 1;
};

const DAY = 86_400_000;

export const photosService = {
  /**
   * Straightens every photo that is still waiting; a missing file is looked for again once a day (the files may be
   * copied to the server after the data). Run by the worker every hour.
   */
  async prepareWaiting(maxMs = 45 * 60_000) {
    const sum: Record<PhotoState, number> = { READY: 0, MISSING: 0, UNREADABLE: 0 };
    const stopAt = Date.now() + maxMs;
    const lookAgain = new Date(Date.now() - DAY);
    const failed: string[] = [];
    while (Date.now() < stopAt && failed.length < 20) {
      const rows = await system().attachment.findMany({
        where: {
          kind: "PHOTO",
          thumbKey: null,
          OR: [{ photoState: null }, { photoState: "MISSING", updatedAt: { lt: lookAgain } }],
          id: { notIn: failed },
        },
        select,
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      if (!rows.length) break;
      for (const row of rows) {
        if (Date.now() > stopAt) break;
        try {
          sum[await preparePhoto(env.UPLOAD_DIR, row, save)]++;
        } catch (err) {
          // Not this photo's fault (disk or database): leave it waiting for the next hour.
          failed.push(row.id);
          logger.warn({ err, id: row.id }, "photos.prepare_failed");
        }
      }
    }
    if (sum.READY || sum.MISSING || sum.UNREADABLE) logger.info(sum, "photos.prepared");
    return sum;
  },

  /** The photo as it should be shown now: one that is still waiting is straightened first. */
  async ready<T extends StoredPhoto & { kind: string; photoState: string | null }>(photo: T): Promise<T> {
    if (photo.kind !== "PHOTO" || photo.photoState || photo.thumbKey) return photo;
    try {
      await preparePhoto(env.UPLOAD_DIR, photo, save);
      const now = await system().attachment.findFirst({ where: { id: photo.id } });
      return now ? { ...photo, ...now } : photo;
    } catch (err) {
      logger.warn({ err, id: photo.id }, "photos.ready_failed");
      return photo;
    }
  },

  /** Turns a photo clockwise and stores it that way. The caller has checked who may do this. */
  turn: (photo: StoredPhoto, turn: Turn) => preparePhoto(env.UPLOAD_DIR, photo, save, turn),
};
