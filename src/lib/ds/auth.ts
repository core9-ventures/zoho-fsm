import "server-only";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { getAccount as getFsmUser, type CurrentUser as FsmUser } from "@/lib/auth";
import { accessOf, core9DomainsFor, tickOf } from "./client-access";
import { fleetTypes, isSameClient, registerClientKey } from "./clients";
import { fleetsByType, type FleetTree } from "./fleet-types";
import { createDb, systemDb, tenantContext, type AppDb } from "./db";
import { env } from "./env";
import { ForbiddenError, UnauthorizedError } from "./errors";
import { pageAllowed, type Access, type Perm } from "./permissions";
import { dsRoleOf, type AppRole } from "./roles";

/**
 * ds-job's lib/auth.ts on FSM's sign-in (one session for both). Same exports, same CurrentUser shape, so ported code
 * keeps working:
 *
 * - who is signed in comes from FSM (`@/lib/auth` getCurrentUser: session cookie or bearer token);
 * - the ds role comes from the FSM role (roles.ts DS_ROLE_OF), the permission flags, client/fleet/transporter limits and
 *   hidden pages from the ds-job columns on FSM's User;
 * - a "client" is an FSM Customer that has ds-job data (legacyId set); `ClientRef.id` is the Customer id and
 *   `ClientRef.key` the ds-job client id ("ul") that User.clients, User.fleets and KNOWN_CLIENTS use.
 */

/** The cookie that remembers which client workspace a person is working in (holds an FSM Customer id). */
export const CLIENT_COOKIE = "ds_client";
/** The cookie that remembers the fleets ticked to look at ("ul:Primary|ul:UPFL"); none = all fleets. */
export const FLEET_COOKIE = "ds_fleet";
/** The phone app has no cookies: it sends the same two choices as headers (same values as the cookies). */
export const CLIENT_HEADER = "x-ds-client";
export const FLEET_HEADER = "x-ds-fleet";
export const FLEET_SEP = "|";

export type ClientRef = {
  /** FSM Customer id. */
  id: string;
  /** ds-job client id (Customer.legacyId), e.g. "ul". */
  key: string;
  /** The FSM company the client belongs to (Core9). */
  companyId: string;
  name: string;
  shortName: string | null;
  /** From the FSM company (ds-job kept these per client). */
  timeZone: string;
  currency: string;
  /** Several clients read together (never picked by a person: each client is looked at on its own). */
  ids?: string[];
};

/** Who is calling, as every layer sees it. */
export type CurrentUser = Access & {
  id: string;
  email: string;
  fullName: string;
  /** The DriveSense role name, when one is set (it decides the short menu for Support and Control Tower). */
  roleTitle: string | null;
  role: AppRole;
  perms: Perm[];
  /** Transporters this person is limited to (empty = all). */
  transporters: string[];
  /** Core9 staff: every client and fleet. False = a client's own user. */
  core9: boolean;
  /** Fleet types this person may see in `client`; null = all (Core9 staff), [] = none assigned yet. */
  fleets: string[] | null;
  hiddenWidgets: string[];
  /** Always false here: passwords are FSM's (its account page), so ds pages never force a change. */
  mustChangePassword: boolean;
  /** Clients this person may open, and the one they are working in now. */
  clients: ClientRef[];
  client: ClientRef;
  /** The fleet box in the header: the fleets this person can pick from in `client`, by type. */
  fleetTree: FleetTree;
  /** Every type and fleet of that box. */
  fleetChoices: string[];
  /** The fleets ticked to look at (every list and number); empty = all of them. A view, not a permission. */
  viewFleets: string[];
  /** The FSM view of the same person (role, company, custom role permissions). */
  fsm: FsmUser;
};

/**
 * The account as stored right now (once per request). A deactivated user is locked out immediately and a role or
 * permission change applies at once, even though the session cookie was issued earlier.
 */
// Keyed by primitives: React cache compares arguments by identity.
const liveAccount = cache(async (userId: string, fsmRole: FsmUser["role"], companyId: string | null) => {
  const role = dsRoleOf(fsmRole);
  if (!role) return null;
  const db = systemDb("ds-auth-check", userId);
  const u = await db.user.findFirst({ where: { id: userId } });
  if (!u || !u.isActive) return null;

  const customers = await db.customer.findMany({
    where: { legacyId: { not: null }, isActive: true, ...(companyId ? { companyId } : {}) },
    select: {
      id: true,
      legacyId: true,
      companyId: true,
      name: true,
      shortName: true,
      company: { select: { timeZone: true, currency: true, isActive: true, deletedAt: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  const all: ClientRef[] = customers
    .filter((c) => c.company.isActive && !c.company.deletedAt)
    .map((c) => ({
      id: c.id,
      key: c.legacyId as string,
      companyId: c.companyId,
      name: c.name,
      shortName: c.shortName,
      timeZone: c.company.timeZone,
      currency: c.company.currency,
    }));
  for (const c of all) registerClientKey(c.id, c.key);

  // Core9 staff (every client): FSM's own staff (Super Admin, Admin, Dispatcher) always. The DriveSense roles
  // (Master Admin, Standard User, Viewer) follow ds-job's rule: Core9 by email domain, else a client's own user.
  const core9Domains = core9DomainsFor(fsmRole, u.email, env.CORE9_DOMAINS);
  const access = accessOf(
    { email: u.email, role, perms: u.perms, permsCustom: u.permsCustom, clients: u.clients, fleets: u.fleets },
    core9Domains,
    all.map((c) => c.key),
  );
  return { u, access, clients: all.filter((c) => access.clients.includes(c.key)) };
});

/** The client that is open: the one picked, else the first. Always one: clients are never mixed. */
async function openOf(clients: ClientRef[]): Promise<ClientRef> {
  const wanted = (await headers()).get(CLIENT_HEADER) || (await cookies()).get(CLIENT_COOKIE)?.value;
  // The cookie holds a Customer id; a ds-job client id ("ul") left from the old portal is accepted too.
  return clients.find((c) => c.id === wanted || c.key === wanted) ?? clients[0];
}

/** FSM's own customers from before the clients came in (no ds-job id). */
const olderCustomers = cache((companyId: string) =>
  systemDb("ds-older-customers").customer.findMany({ where: { companyId, legacyId: null }, select: { id: true, name: true } }),
);

/** The Customer ids of the client that is open, with its older FSM customer. Undefined: this person has no clients to pick from. */
export async function openCustomers(user: FsmUser): Promise<string[] | undefined> {
  const account = await liveAccount(user.id, user.role, user.companyId);
  if (!account?.clients.length) return undefined;
  const open = await openOf(account.clients);
  return [open.id, ...(await olderCustomers(open.companyId)).filter((c) => isSameClient(open, c.name)).map((c) => c.id)];
}

/** The fleets a client's register really holds, most vehicles first; null when none is recorded (once per request). */
const fleetsInUse = cache(async (customerId: string): Promise<string[] | null> => {
  const rows = await systemDb("ds-fleet-choices").vehicle.groupBy({
    by: ["fleet"],
    where: { customerId, archived: false, NOT: [{ fleet: null }, { fleet: "" }] },
    _count: true,
  });
  const names = rows.sort((a, b) => b._count - a._count).flatMap((r) => (r.fleet ? [r.fleet] : []));
  return names.length ? names : null;
});

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const fsm = await getFsmUser();
  if (!fsm) return null;
  const account = await liveAccount(fsm.id, fsm.role, fsm.companyId);
  if (!account || account.clients.length === 0) return null;
  const { u, access, clients } = account;

  const jar = await cookies();
  const h = await headers();
  const client = await openOf(clients);
  const fleets = access.fleets(client);
  const fleetsIn = async (c: ClientRef) => access.fleets(c) ?? (await fleetsInUse(c.id)) ?? fleetTypes(c);
  const fleetTree: FleetTree = [{ client: client.name, types: fleetsByType(client, await fleetsIn(client), (f) => f) }];
  const fleetChoices = fleetTree.flatMap((c) => c.types.flatMap((t) => [t.value, ...t.fleets.map((f) => f.value)]));
  // Stored with their client ("ul:Primary|ul:UPFL"): another client opens on all fleets, and back here the pick is kept.
  const picked = (h.get(FLEET_HEADER) ?? jar.get(FLEET_COOKIE)?.value ?? "").split(FLEET_SEP);
  return {
    fleetTree,
    fleetChoices,
    viewFleets: fleetChoices.filter((f) => picked.includes(tickOf(client, clients, f))),
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    roleTitle: u.roleTitle,
    role: access.role,
    perms: access.perms,
    transporters: access.role === "SUPER_ADMIN" ? [] : u.transporters,
    core9: access.core9,
    fleets,
    hiddenPages: u.hiddenPages,
    hiddenFields: u.hiddenFields,
    hiddenWidgets: u.hiddenWidgets,
    mustChangePassword: false,
    clients,
    client,
    fsm,
  };
}

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  if (user.mustChangePassword) throw new ForbiddenError("Change your password first.");
  return user;
}

/** Throws unless `check(user)` holds, e.g. `requireAccess(user, canWriteRecords)`. */
export function requireAccess(user: CurrentUser, check: (a: CurrentUser) => boolean, message?: string) {
  if (!check(user)) throw new ForbiddenError(message ?? "You do not have permission to do this.");
}

export function requirePage(user: CurrentUser, page: string, clientHidden: readonly string[] = []) {
  if (!pageAllowed(user, page, clientHidden)) throw new ForbiddenError("This page is not available to you.");
}

/** The database client for this caller, scoped to the client they are working in and the fleets they may see. */
export function dbFor(user: CurrentUser): AppDb {
  return createDb(tenantContext(user.client, user.id, user.fleets));
}

/** Request path (set by middleware) for layouts that need it. The real path, with its /ds prefix. */
export async function currentPathname() {
  return (await headers()).get("x-pathname") ?? "";
}
