import "server-only";
import { Prisma } from "@prisma/client";
import type { CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";

/** Per-client settings, one JSON value per key (billing stamps, Zoho and Job Tracker state, layouts). */
export const settings = {
  async get<T>(db: AppDb, key: string, fallback: T): Promise<T> {
    const row = await db.customerSetting.findFirst({ where: { key } });
    return (row?.value as T) ?? fallback;
  },
  async set(db: AppDb, user: CurrentUser, key: string, value: unknown, action: string) {
    const row = await db.customerSetting.findFirst({ where: { key } });
    return withAuditNote({ action, label: key, byName: user.fullName }, () =>
      row
        ? db.customerSetting.update({ where: { id: row.id }, data: { value: value as Prisma.InputJsonValue } })
        : db.customerSetting.create({ data: { companyId: user.client.companyId, customerId: user.client.id, key, value: value as Prisma.InputJsonValue } }),
    );
  },
};
