/** Straightens the photos that are still waiting, from a script (the worker does the same every hour). */
import type { PrismaClient } from "@prisma/client";
import { preparePhoto, type PhotoState, type SavePhoto } from "../../src/modules/photos/photos.prepare";

export async function prepareAll(prisma: PrismaClient, root: string, where: { companyId?: string } = {}) {
  const save: SavePhoto = async (id, fromKey, change) =>
    (await prisma.attachment.updateMany({ where: { id, storageKey: fromKey }, data: change })).count === 1;
  const sum: Record<PhotoState, number> = { READY: 0, MISSING: 0, UNREADABLE: 0 };
  let after = "";
  for (;;) {
    const rows = await prisma.attachment.findMany({
      where: {
        ...where,
        kind: "PHOTO",
        deletedAt: null,
        thumbKey: null,
        OR: [{ photoState: null }, { photoState: "MISSING" }],
        id: { gt: after },
      },
      select: { id: true, fileName: true, storageKey: true, thumbKey: true },
      orderBy: { id: "asc" },
      take: 100,
    });
    if (!rows.length) return sum;
    for (const row of rows) sum[await preparePhoto(root, row, save)]++;
    after = rows[rows.length - 1].id;
    console.log(`Photos: ${sum.READY} ready, ${sum.MISSING} missing, ${sum.UNREADABLE} not readable so far`);
  }
}
