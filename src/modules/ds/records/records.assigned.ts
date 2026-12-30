import "server-only";
import type { CurrentUser } from "@/lib/ds/auth";
import { systemDb } from "@/lib/db";

/** Who the office gave this visit to (kept in the record's `extra`); null for a visit someone logged themselves. */
export const assignedTo = (extra: unknown) => ((extra ?? {}) as { assignedTo?: { id: string; name: string } }).assignedTo ?? null;

/** The open visits given to this person, of every client they may open. */
export const assignedVisits = (user: CurrentUser) =>
  systemDb("visits assigned to a technician", user.id).serviceRecord.findMany({
    where: {
      customerId: { in: user.clients.map((c) => c.id) },
      deletedAt: null,
      archived: false,
      submittedAt: null,
      extra: { path: ["assignedTo", "id"], equals: user.id },
    },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    select: { id: true, code: true, type: true, plate: true, date: true, time: true, notes: true, customerId: true, customer: { select: { name: true } } },
  });
