import { isAdminRole, type AppRole } from "./roles";

/**
 * The portal's permission flags (config/access.json › rolePerms). Each role has defaults; a person's own list on the
 * Users page replaces them when `permsCustom` is set.
 */
export const PERMS = [
  { key: "create", label: "Create and edit records" },
  { key: "pics", label: "Upload pictures" },
  { key: "inventory", label: "Manage devices and inventory" },
  { key: "approve", label: "Approve corrections, admin tools" },
  { key: "export", label: "Export data" },
  { key: "users", label: "Manage users" },
] as const;
export type Perm = (typeof PERMS)[number]["key"];
export const PERM_KEYS: Perm[] = PERMS.map((p) => p.key);

export const ROLE_PERMS: Record<AppRole, Perm[]> = {
  SUPER_ADMIN: ["create", "pics", "inventory", "approve", "export", "users"],
  MASTER_ADMIN: ["create", "pics", "inventory", "approve", "export"],
  STANDARD_USER: ["create", "pics", "inventory", "export"],
  VIEWER: ["export"],
};

/** Field groups a person can be blocked from seeing (Users › details). */
export const HIDEABLE_FIELDS = [
  { key: "tech", label: "Technician names" },
  { key: "device", label: "Device serials" },
  { key: "pics", label: "Pictures and evidence" },
  { key: "notes", label: "Notes" },
  { key: "tamper", label: "Tampering" },
  { key: "life", label: "Vehicle life timeline" },
] as const;
export type HideableField = (typeof HIDEABLE_FIELDS)[number]["key"];

export function parsePerms(value: unknown): Perm[] {
  if (!Array.isArray(value)) return [];
  return value.filter((p): p is Perm => typeof p === "string" && (PERM_KEYS as string[]).includes(p));
}

/** What a person may do: role defaults, or their own list. */
export function effectivePerms(role: AppRole, perms: readonly string[], permsCustom: boolean): Perm[] {
  return permsCustom ? parsePerms(perms) : [...ROLE_PERMS[role]];
}

/** Everything the access checks need about a person. */
export type Access = {
  role: AppRole;
  perms: readonly Perm[];
  hiddenPages: readonly string[];
  hiddenFields: readonly string[];
  /** Looking at all clients: everything can be read, nothing that belongs to a client can be changed. */
  readOnly?: boolean;
};

const WRITE_PERMS: Perm[] = ["create", "pics", "inventory"];
export const can = (a: Pick<Access, "perms" | "readOnly">, perm: Perm) =>
  a.perms.includes(perm) && !(a.readOnly && WRITE_PERMS.includes(perm));

/** Billing (invoices, delivery notes, rates, finance): admin roles only. */
export const canSeeBilling = (a: Pick<Access, "role">) => isAdminRole(a.role);
/** Admin page and tools (old portal: `approve` or Super Admin). */
export const isPortalAdmin = (a: Access) => a.role === "SUPER_ADMIN" || can(a, "approve");
/** Users page (old portal: Super Admin or the `users` permission). */
export const canManageUsers = (a: Access) => a.role === "SUPER_ADMIN" || can(a, "users");
/** Records: `create` or an admin role. */
export const canWriteRecords = (a: Access) => !a.readOnly && (can(a, "create") || isAdminRole(a.role));
/** Devices and moves: `inventory`, `create` or an admin role. */
export const canWriteDevices = (a: Access) =>
  !a.readOnly && (can(a, "inventory") || can(a, "create") || isAdminRole(a.role));
/** Anything else that changes data (vehicles, boards…): everyone except Viewers. */
export const canWrite = (a: Access) => !a.readOnly && a.role !== "VIEWER";
export const fieldHidden = (a: Pick<Access, "hiddenFields">, field: HideableField) => a.hiddenFields.includes(field);

/** Pages that can never be hidden from a person who may otherwise open them. */
const ALWAYS_VISIBLE = new Set(["dashboard", "users", "admin"]);

/** The page key of a path ("/ds/fleet/AAAY125" → "fleet"; the /ds prefix of the merge is ignored). */
export const pageKeyOf = (pathname: string) =>
  pathname
    .replace(/^\/+/, "")
    .replace(/^ds(\/|$)/, "")
    .split("/")[0] || "dashboard";

/**
 * May this person open this page? Mirrors the old portal's `pageAllowed` (core.js:380), but runs on the server.
 * `clientHidden` is the client's layout setting (Admin › Layout › hidden pages).
 */
export function pageAllowed(a: Access, page: string, clientHidden: readonly string[] = []): boolean {
  if (page === "invoicing" && !canSeeBilling(a)) return false;
  if (page === "admin" && !isPortalAdmin(a)) return false;
  if (page === "users" && !canManageUsers(a)) return false;
  if (page === "pictures" && fieldHidden(a, "pics")) return false;
  if (ALWAYS_VISIBLE.has(page)) return true;
  if (clientHidden.includes(page)) return false;
  return !a.hiddenPages.includes(page);
}
