import "server-only";
import type { CurrentUser } from "@/lib/ds/auth";
import { isCore9Email, NO_FLEET } from "@/lib/ds/client-access";
import { systemDb, withAuditNote } from "@/lib/ds/db";
import { env } from "@/lib/ds/env";
import { AppError, BadRequestError, ForbiddenError } from "@/lib/ds/errors";
import { logger } from "@/lib/ds/logger";
import { isPortalAdmin } from "@/lib/ds/permissions";
import { accessFor } from "@/lib/ds/role-titles";
import { hetuAccounts, hetuRead } from "@/modules/ds/integrations";
import {
  clientPeople, core9People, HETU_USER_GROUPS_SQL, HETU_USERS_SQL, hetuPeople,
  type HetuGroupRow, type HetuUserRow,
} from "./hetu-people";
import { usersService } from "./users.service";

/** Whose people: the open client's, or Core9's own. */
export type PeopleOf = "client" | "core9";

/** One ticked person; `email` only for someone whose DriveSense login has none of their own. */
export type Chosen = { id: string; email?: string };

/** Seeing everyone's logins is for Core9's admins, whatever other rights a person has. */
export const canAddFromHetu = (u: CurrentUser) => u.core9 && isPortalAdmin(u) && !u.transporters.length;
const db = (u: CurrentUser) => systemDb("ds-users-admin", u.id);

export const hetuPeopleService = {
  on: () => hetuAccounts().length > 0,

  /** Reads Hetu's user list now (SELECT only) and says who could get an account. Saves nothing. */
  async suggestions(u: CurrentUser, of: PeopleOf, now = new Date()) {
    if (!canAddFromHetu(u)) throw new ForbiddenError();
    const accounts = hetuAccounts();
    if (!accounts.length) throw new BadRequestError("DriveSense (Hetu) is not connected on this server.");
    const reads = await Promise.all(
      accounts.map(async (a) => ({
        account: a.key,
        users: await hetuRead<HetuUserRow>(a.settings, HETU_USERS_SQL),
        groups: await hetuRead<HetuGroupRow>(a.settings, HETU_USER_GROUPS_SQL),
      })),
    ).catch((err) => {
      // The message can name the server: it goes to the log, not to the screen.
      logger.error({ err }, "hetu.people_failed");
      throw new BadRequestError("DriveSense (Hetu) did not answer. Please try again in a few minutes.");
    });
    const { people, noEmail } = hetuPeople(reads);
    const [existing, options] = await Promise.all([
      // Everyone of the company, also technicians and staff this page does not list: an email is used once.
      db(u).user.findMany({ where: { companyId: u.client.companyId }, select: { email: true, clients: true, fleets: true } }),
      usersService.fleetOptions(u),
    ]);
    const clients = u.clients.map((c) => ({
      key: c.key,
      name: c.name,
      fleets: (options.find((o) => o.customerId === c.key)?.fleets ?? [])
        .map((f) => f.key.slice(c.key.length + 1))
        .filter((f) => f !== NO_FLEET),
    }));
    const list = of === "core9"
      ? core9People(people, env.CORE9_DOMAINS, existing, now)
      : clientPeople(people, u.client.key, clients, env.CORE9_DOMAINS, existing, now);
    return { list, noEmail };
  },

  /**
   * Adds the chosen people. The list is read again, so names, roles and fleets always come from Hetu and not from the
   * browser. A new account has no password: it cannot sign in until someone gives it one. No email is sent.
   */
  async add(u: CurrentUser, of: PeopleOf, people: Chosen[]) {
    const { list } = await hetuPeopleService.suggestions(u, of);
    const chosen = new Map(people.map((p) => [p.id, p.email]));
    const result = { added: 0, updated: 0, failed: [] as string[] };
    for (const p of list) {
      if (!chosen.has(p.id) || p.state === "have") continue;
      // Only someone without an own email in Hetu gets the typed one.
      const email = p.email || (chosen.get(p.id) ?? "").trim().toLowerCase();
      try {
        if (!p.email && !isCore9Email(email, env.CORE9_DOMAINS)) throw new BadRequestError("Type this person's own Core9 email.");
        if (p.state === "new" && (await db(u).user.findFirst({ where: { companyId: u.client.companyId, email }, select: { id: true } })))
          throw new BadRequestError("This email is already a user.");
        if (p.state === "add") {
          await usersService.addClient(u, p.email, p.fleets);
          result.updated++;
          continue;
        }
        const access = p.roleTitle ? accessFor(p.roleTitle) : { role: "VIEWER" as const, perms: [] };
        const data = {
          companyId: u.client.companyId,
          email,
          fullName: p.name,
          role: access.role,
          roleTitle: p.roleTitle,
          permsCustom: true,
          perms: access.perms,
          clients: of === "core9" ? [] : [u.client.key],
          fleets: p.fleets,
          note: `From DriveSense (Hetu role: ${p.hetuRole || "none"})`,
          // Not a password: nothing matches an empty hash.
          passwordHash: "",
          mustChangePassword: true,
          createdById: u.id,
        };
        usersService.assertEmail(email);
        await withAuditNote({ action: "Added user", label: p.name, byName: u.fullName }, () => db(u).user.create({ data }));
        result.added++;
      } catch (err) {
        if (!(err instanceof AppError)) logger.error({ err }, "hetu.person_failed");
        result.failed.push(`${p.name}: ${err instanceof AppError ? err.message : "could not be saved"}`);
      }
    }
    return result;
  },
};
