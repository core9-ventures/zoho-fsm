"use server";

import { z } from "zod";
import { runAction } from "@/lib/action";

/** The newest notifications of the signed-in person. */
export async function myNotificationsAction() {
  return runAction({ input: z.undefined() }, undefined, async ({ db, user }) => {
    if (!user.companyId) return { unread: 0, items: [] };
    const [unread, items] = await Promise.all([
      db.notification.count({ where: { userId: user.id, isRead: false } }),
      db.notification.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: { id: true, title: true, body: true, link: true, isRead: true, createdAt: true },
      }),
    ]);
    return { unread, items };
  });
}

/** Marks one notification read, or all of them. Only the person's own. */
export async function readNotificationsAction(id?: unknown) {
  return runAction({ input: z.string().max(40).optional() }, id, async ({ db, user, input }) => {
    if (!user.companyId) return;
    await db.notification.updateMany({ where: { userId: user.id, isRead: false, ...(input && { id: input }) }, data: { isRead: true } });
  });
}
