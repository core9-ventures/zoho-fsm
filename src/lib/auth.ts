import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import { auth } from "@/auth";
import { createDb, systemContext, systemDb, tenantContext, type AppDb } from "./db";
import { openCustomers } from "./ds/auth";
import { ForbiddenError, UnauthorizedError } from "./errors";
import {
  hasPermission,
  parsePermissions,
  permissionForPage,
  type AppPermission,
  type PermissionRule,
} from "./permissions";
import type { AppRole } from "./roles";
import { bearerFrom, verifyAccessToken } from "./tokens";

/** Who is calling, from the bearer token (mobile/API) or the Auth.js session cookie (web). */
export type CurrentUser = {
  id: string;
  role: AppRole;
  customRoleId: string | null;
  customRoleName: string | null;
  permissions: AppPermission[];
  companyId: string | null;
  fullName: string;
  email: string;
  via: "bearer" | "session";
  /** The client an office person has open, as Customer ids: pages, counters and exports show only its rows. */
  openClient?: readonly string[];
};

/** The same person without the limit to the open client: saving, and questions about the whole team's time. */
export const everyClient = (user: CurrentUser): CurrentUser => ({ ...user, openClient: undefined });

/**
 * The account as stored right now (once per request). A deactivated user or disabled company is
 * locked out immediately, and a role change applies at once — even though the session cookie or
 * access token was issued earlier.
 */
const liveAccount = cache(async (userId: string) => {
  const u = await systemDb("auth-check").user.findFirst({
    where: { id: userId },
    select: {
      isActive: true,
      role: true,
      customRoleId: true,
      customRole: { select: { name: true, permissions: true } },
      companyId: true,
      fullName: true,
      email: true,
      company: { select: { isActive: true, deletedAt: true } },
    },
  });
  if (!u || !u.isActive) return null;
  if (u.company && (!u.company.isActive || u.company.deletedAt)) return null;
  return u;
});

export async function getCurrentUser(reqHeaders?: Headers): Promise<CurrentUser | null> {
  const user = await getAccount(reqHeaders);
  // The phone app and technicians work across clients.
  if (!user || user.via === "bearer" || user.role === "TECHNICIAN") return user;
  return { ...user, openClient: await openCustomers(user) };
}

/** Who is signed in, without looking at which client is open. */
export async function getAccount(reqHeaders?: Headers): Promise<CurrentUser | null> {
  const h = reqHeaders ?? (await headers());
  const bearer = bearerFrom(h);

  let identity: { id: string; via: CurrentUser["via"] } | null = null;
  if (bearer) {
    const claims = await verifyAccessToken(bearer);
    // A bad bearer token never falls back to the cookie: the client asked to be judged by it.
    if (!claims) return null;
    identity = { id: claims.sub, via: "bearer" };
  } else {
    const session = await auth();
    if (!session?.user?.id) return null;
    identity = { id: session.user.id, via: "session" };
  }

  const account = await liveAccount(identity.id);
  if (!account) return null;
  return {
    id: identity.id,
    role: account.role as AppRole,
    customRoleId: account.customRoleId,
    customRoleName: account.customRole?.name ?? null,
    permissions: parsePermissions(account.customRole?.permissions),
    companyId: account.companyId,
    fullName: account.fullName,
    email: account.email,
    via: identity.via,
  };
}

export async function requireUser(reqHeaders?: Headers): Promise<CurrentUser> {
  const user = await getCurrentUser(reqHeaders);
  if (!user) throw new UnauthorizedError();
  return user;
}

export function requireRole(user: CurrentUser, roles: readonly AppRole[]) {
  if (!roles.includes(user.role)) throw new ForbiddenError();
}

export function requireBuiltinRole(user: CurrentUser, roles: readonly AppRole[]) {
  if (user.customRoleId || !roles.includes(user.role)) throw new ForbiddenError();
}

/** Built-in roles are gated by `requireRole`; custom roles must also hold the permission (any of a list). */
export function requirePermission(user: CurrentUser, permission: PermissionRule | null) {
  if (!user.customRoleId) return;
  const needed: readonly AppPermission[] =
    permission === null ? [] : typeof permission === "string" ? [permission] : permission;
  if (!needed.some((p) => hasPermission(user.permissions, p))) {
    throw new ForbiddenError("Your role does not have permission to do this.");
  }
}

export function requirePagePermission(user: CurrentUser, pathname: string) {
  requirePermission(user, permissionForPage(pathname));
}

/**
 * The database client for this caller: tenant-scoped for company users; system context only for
 * a SUPER_ADMIN, who has no company.
 */
export function dbFor(user: CurrentUser): AppDb {
  if (user.companyId) return createDb(tenantContext(user.companyId, user.id, user.openClient));
  if (user.role === "SUPER_ADMIN") return createDb(systemContext("super-admin", user.id, user.openClient));
  throw new ForbiddenError("Your account is not linked to a company.");
}
