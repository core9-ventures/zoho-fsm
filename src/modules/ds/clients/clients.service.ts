import "server-only";
import { z } from "zod";
import type { CurrentUser } from "@/lib/ds/auth";
import { systemDb, systemTx, withAuditNote } from "@/lib/ds/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";
import { OPEN_WORK_ORDER_STATUSES } from "@/lib/statuses";

/**
 * Client workspaces (legacy CLIENTS list + "Add client"). FSM merge: a client is a Customer of Core9's company with a
 * ds-job id (`legacyId`, e.g. "ul"); each client's data is kept apart by `customerId`. Time zone and currency are the
 * company's. Clients are created by a Super Admin only, in system context (a new client has no rows its own context
 * could see yet).
 */
export const clientSchema = z.object({
  id: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9-]{1,19}$/, "2 to 20 letters, digits or dashes, starting with a letter (e.g. nestle)"),
  name: z.string().trim().min(2, "Enter the client's name").max(80),
  shortName: z.string().trim().max(20).optional().or(z.literal("")),
});
export type ClientInput = z.infer<typeof clientSchema>;

const db = (u: CurrentUser) => systemDb("ds-clients-admin", u.id);

/** One client of this company, for a Super Admin. `deleted` says which kind is looked for. */
async function clientFor(u: CurrentUser, id: string, deleted = false) {
  if (u.role !== "SUPER_ADMIN") throw new ForbiddenError("Only a Super Admin can change clients.");
  const c = await db(u).customer.findFirst({
    where: { id, companyId: u.client.companyId, legacyId: { not: null }, deletedAt: deleted ? { not: null } : null },
    select: { id: true, name: true },
  });
  if (!c) throw new NotFoundError("Client", id);
  return c;
}

/** Two people closing the last two clients together: the second one waits here, and then finds only one left. */
const oneAtATime = <T>(u: CurrentUser, fn: () => Promise<T>) =>
  systemTx("close a client", u.id, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`close-client:${u.client.companyId}`}))`;
    return fn();
  });

/** Somebody must always have a client to open. */
async function notTheLast(u: CurrentUser, id: string) {
  const others = { companyId: u.client.companyId, legacyId: { not: null }, isActive: true, id: { not: id } };
  if (!(await db(u).customer.count({ where: others }))) throw new ConflictError("This is the last open client. Add or restore another one first.");
}

export const clientsService = {
  /** Every DriveSense client of the company, also the archived and the deleted ones. `id` is the Customer id, `key` the ds-job id. */
  async list(u: CurrentUser) {
    const rows = await db(u).customer.findMany({
      where: { companyId: u.client.companyId, legacyId: { not: null }, deletedAt: undefined },
      select: {
        id: true,
        legacyId: true,
        name: true,
        shortName: true,
        isActive: true,
        deletedAt: true,
        _count: { select: { vehicles: { where: { deletedAt: null } }, serviceRecords: { where: { deletedAt: null } } } },
        company: { select: { timeZone: true, currency: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((c) => ({
      id: c.id,
      key: c.legacyId as string,
      name: c.name,
      shortName: c.shortName,
      isActive: c.isActive && !c.deletedAt,
      deleted: !!c.deletedAt,
      vehicles: c._count.vehicles,
      records: c._count.serviceRecords,
      timeZone: c.company.timeZone,
      currency: c.company.currency,
    }));
  },

  async create(u: CurrentUser, input: ClientInput) {
    if (u.role !== "SUPER_ADMIN") throw new ForbiddenError("Only a Super Admin can add a client.");
    const companyId = u.client.companyId;
    const same = await db(u).customer.findFirst({ where: { companyId, legacyId: input.id, deletedAt: undefined }, select: { name: true, deletedAt: true } });
    if (same)
      throw new ConflictError(
        same.deletedAt
          ? `The id "${input.id}" belongs to ${same.name}, which was deleted. Restore it under Manage clients, or use another id.`
          : `A client with the id "${input.id}" already exists.`,
      );
    return withAuditNote({ action: "Added a client", label: input.name, byName: u.fullName }, () =>
      db(u).customer.create({
        data: {
          companyId,
          legacyId: input.id,
          type: "BUSINESS",
          name: input.name,
          shortName: input.shortName || null,
          createdById: u.id,
        },
      }),
    );
  },

  /** Archives a client (nobody can open it, its data stays) or brings it back. */
  async setActive(u: CurrentUser, id: string, isActive: boolean) {
    const c = await clientFor(u, id);
    const save = () =>
      withAuditNote({ action: isActive ? "Restored a client" : "Archived a client", label: c.name, byName: u.fullName }, () =>
        db(u).customer.update({ where: { id }, data: { isActive, updatedById: u.id } }),
      );
    if (isActive) return save();
    return oneAtATime(u, async () => {
      await notTheLast(u, id);
      return save();
    });
  },

  /** Takes a client out of the whole app. Its records stay in the database untouched, so `undelete` brings all of it back. */
  async remove(u: CurrentUser, id: string) {
    const c = await clientFor(u, id);
    const open = await db(u).workOrder.count({ where: { companyId: u.client.companyId, customerId: id, status: { in: OPEN_WORK_ORDER_STATUSES } } });
    if (open) throw new ConflictError(`${c.name} has ${open} open work order${open === 1 ? "" : "s"}. Complete or cancel ${open === 1 ? "it" : "them"} first.`);
    return oneAtATime(u, async () => {
      await notTheLast(u, id);
      return withAuditNote({ action: "Deleted a client", label: c.name, byName: u.fullName }, () =>
        db(u).customer.update({ where: { id }, data: { isActive: false, deletedAt: new Date(), updatedById: u.id } }),
      );
    });
  },

  async undelete(u: CurrentUser, id: string) {
    const c = await clientFor(u, id, true);
    return withAuditNote({ action: "Restored a deleted client", label: c.name, byName: u.fullName }, () =>
      db(u).customer.update({ where: { id, deletedAt: { not: null } }, data: { isActive: true, deletedAt: null, updatedById: u.id } }),
    );
  },
};
