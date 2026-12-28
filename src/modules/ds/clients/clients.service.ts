import "server-only";
import { z } from "zod";
import type { CurrentUser } from "@/lib/ds/auth";
import { systemDb, withAuditNote } from "@/lib/ds/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";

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

export const clientsService = {
  /** Every DriveSense client of the company, open or closed. `id` is the Customer id, `key` the ds-job id. */
  async list(u: CurrentUser) {
    const rows = await db(u).customer.findMany({
      where: { companyId: u.client.companyId, legacyId: { not: null } },
      select: {
        id: true,
        legacyId: true,
        name: true,
        shortName: true,
        isActive: true,
        company: { select: { timeZone: true, currency: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((c) => ({
      id: c.id,
      key: c.legacyId as string,
      name: c.name,
      shortName: c.shortName,
      isActive: c.isActive,
      timeZone: c.company.timeZone,
      currency: c.company.currency,
    }));
  },

  async create(u: CurrentUser, input: ClientInput) {
    if (u.role !== "SUPER_ADMIN") throw new ForbiddenError("Only a Super Admin can add a client.");
    const companyId = u.client.companyId;
    if (await db(u).customer.findFirst({ where: { companyId, legacyId: input.id }, select: { id: true } }))
      throw new ConflictError(`A client with the id "${input.id}" already exists.`);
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

  async setActive(u: CurrentUser, id: string, isActive: boolean) {
    if (u.role !== "SUPER_ADMIN") throw new ForbiddenError("Only a Super Admin can change clients.");
    const c = await db(u).customer.findFirst({
      where: { id, companyId: u.client.companyId, legacyId: { not: null } },
      select: { id: true, name: true },
    });
    if (!c) throw new NotFoundError("Client", id);
    const others = { companyId: u.client.companyId, legacyId: { not: null }, isActive: true, id: { not: id } };
    if (!isActive && !(await db(u).customer.count({ where: others }))) throw new ConflictError("This is the last open client. Add or reopen another one first.");
    return withAuditNote(
      { action: isActive ? "Reopened a client" : "Closed a client", label: c.name, byName: u.fullName },
      () => db(u).customer.update({ where: { id }, data: { isActive, updatedById: u.id } }),
    );
  },
};
