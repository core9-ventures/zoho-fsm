import type { AppRole } from "./roles";

export const PERMISSION_ACTIONS = ["view", "create", "edit", "delete"] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export const PERMISSION_RESOURCES = [
  { key: "dashboard", label: "Dashboard" },
  { key: "requests", label: "Service requests" },
  { key: "workOrders", label: "Work orders" },
  { key: "installations", label: "Installations" },
  { key: "devices", label: "Device stock" },
  { key: "dispatch", label: "Dispatch board" },
  { key: "liveMap", label: "Live map" },
  { key: "nd", label: "Non Dedicated (ND)" },
  { key: "customers", label: "Customers" },
  { key: "assets", label: "Assets" },
  { key: "estimates", label: "Estimates" },
  { key: "invoices", label: "Invoices" },
  { key: "maintenance", label: "Maintenance plans" },
  { key: "reports", label: "Reports" },
  { key: "users", label: "Users & technicians" },
  { key: "catalog", label: "Service catalog" },
  { key: "checklists", label: "Checklist templates" },
  { key: "settings", label: "Company settings" },
  { key: "field", label: "Field app" },
] as const;

export type PermissionResource = (typeof PERMISSION_RESOURCES)[number]["key"];

/** Single-purpose permissions that do not fit the view/create/edit/delete grid. */
export const PERMISSION_EXTRAS = [
  {
    key: "workOrders:close",
    label: "QA: verify and close work orders",
    hint: "Close a completed work order, or send it back for rework.",
  },
] as const;
export type ExtraPermission = (typeof PERMISSION_EXTRAS)[number]["key"];

export type AppPermission = `${PermissionResource}:${PermissionAction}` | ExtraPermission;
/** One permission, or a list where holding ANY of them is enough. */
export type PermissionRule = AppPermission | readonly AppPermission[];

export const PERMISSIONS: AppPermission[] = [
  ...PERMISSION_RESOURCES.flatMap(({ key }) => PERMISSION_ACTIONS.map((action) => `${key}:${action}` as AppPermission)),
  ...PERMISSION_EXTRAS.map((extra) => extra.key as AppPermission),
];

type Holder = {
  role: string;
  customRoleId: string | null;
  permissions: readonly AppPermission[];
  /** Only a Super Admin, and the people they allow, may delete (see `isDelete`). */
  superAdmin?: boolean;
  canDelete?: boolean;
};

/**
 * Deleting office records. "field:delete" is left out: a technician taking a wrong photo off their own open job is
 * part of doing the job.
 */
export const isDelete = (permission: AppPermission) => permission.endsWith(":delete") && permission !== "field:delete";

export const DELETE_REFUSED = "Only the Super Admin, or someone they allow, can delete.";

/**
 * QA: may close a completed work order or send it back. Built-in Admin and Dispatcher can by
 * default; a custom role needs the explicit "workOrders:close" permission; technicians never can.
 */
export function canQa(user: Holder): boolean {
  if (user.customRoleId) return user.permissions.includes("workOrders:close");
  return user.role === "ADMIN" || user.role === "DISPATCHER";
}

/**
 * For screens: may this user do it, so should the button show? Same rule as `requirePermission` on the server
 * (built-in roles are gated by role; a custom role must hold the permission). Deleting also needs the right that the
 * Super Admin gives per user; the Super Admin may always delete.
 */
export function may(user: Omit<Holder, "role">, permission: AppPermission): boolean {
  if (isDelete(permission)) {
    if (user.superAdmin) return true;
    if (!user.canDelete) return false;
  }
  return !user.customRoleId || user.permissions.includes(permission);
}

const API_RESOURCES: Record<string, PermissionResource> = {
  assets: "assets",
  "checklist-templates": "checklists",
  customers: "customers",
  dispatch: "dispatch",
  estimates: "estimates",
  invoices: "invoices",
  reports: "reports",
  requests: "requests",
  "service-items": "catalog",
  users: "users",
  "work-orders": "workOrders",
  attachments: "workOrders",
  installations: "installations",
  devices: "devices",
  "device-options": "devices",
  "company/settings": "settings",
  maintenance: "maintenance",
  dashboard: "dashboard",
  roles: "users",
  field: "field",
  nd: "nd",
};

export function permissionForApi(pathname: string, method: string): PermissionRule | null {
  const path = pathname.replace(/^\/api\/v1\/?/, "");
  if (/^work-orders\/[^/]+\/invoice$/.test(path) && method !== "GET") return "invoices:create";
  // The Device model / Device type lists: the technician's form reads them, the office edits them.
  if (path === "device-options" && method === "GET") return ["devices:view", "installations:view", "field:view"];
  // Same permission the screen asks for, so the API and the UI can never disagree.
  if (/^work-orders\/[^/]+\/schedule$/.test(path)) return method === "GET" ? "dispatch:view" : "dispatch:edit";
  if (/^work-orders\/[^/]+\/status$/.test(path) && method === "POST") return ["workOrders:edit", "workOrders:close"];
  if (/^(requests|estimates)\/[^/]+\/convert$/.test(path) && method === "POST") return "workOrders:create";
  // An Excel import adds records, so it needs "create" (it is a POST on a fixed name, not on a record id).
  const importOf = method === "POST" ? /^(customers|assets|requests|users|service-items)\/import$/.exec(path) : null;
  if (importOf) return `${API_RESOURCES[importOf[1]]}:create` as AppPermission;
  const resource =
    API_RESOURCES[Object.keys(API_RESOURCES).find((key) => path === key || path.startsWith(`${key}/`)) ?? ""];
  if (!resource) return null;

  // ND chat: marking messages read is part of viewing; deleting your own message is part of sending (the service
  // allows only your own, within the time limit, and Admin any).
  if (path === "nd/messages/read" && method === "POST") return "nd:view";
  if (/^nd\/messages\/[^/]+$/.test(path) && method === "DELETE") return "nd:create";
  // Files of a job are shown to the office (work orders) and to the technician it is assigned to (field).
  if (resource === "workOrders" && /^attachments\//.test(path) && method === "GET")
    return ["workOrders:view", "installations:view", "field:view", "nd:view"];
  const segments = path.split("/").filter(Boolean);
  const hasRecordId = segments.length > 1 && segments[1] !== "summary" && segments[1] !== "board";
  const action: PermissionAction =
    method === "GET" || method === "HEAD"
      ? "view"
      : method === "DELETE"
        ? "delete"
        : method === "POST" && !hasRecordId
          ? "create"
          : "edit";
  return `${resource}:${action}`;
}

export function permissionForPage(pathname: string): AppPermission | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  const routes: Record<string, PermissionResource> = {
    "/dashboard": "dashboard",
    "/requests": "requests",
    "/work-orders": "workOrders",
    "/installations": "installations",
    "/devices": "devices",
    "/new-installation": "field",
    "/my-installations": "field",
    "/dispatch": "dispatch",
    "/live-map": "liveMap",
    "/nd": "nd",
    "/customers": "customers",
    "/assets": "assets",
    "/estimates": "estimates",
    "/invoices": "invoices",
    "/maintenance": "maintenance",
    "/reports": "reports",
    "/users": "users",
    "/catalog": "catalog",
    "/checklists": "checklists",
    "/settings": "settings",
    "/roles": "users",
    "/my-jobs": "field",
  };
  const route = Object.keys(routes).find((key) => path === key || path.startsWith(`${key}/`));
  return route ? `${routes[route]}:view` : null;
}

export function parsePermissions(value: unknown): AppPermission[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (permission): permission is AppPermission =>
      typeof permission === "string" && PERMISSIONS.includes(permission as AppPermission),
  );
}

export function hasPermission(permissions: readonly AppPermission[], permission: AppPermission): boolean {
  return permissions.includes(permission);
}

export function homeForPermissions(role: AppRole, permissions: readonly AppPermission[]): string {
  const allowedPaths: Partial<Record<AppRole, string[]>> = {
    ADMIN: [
      "/dashboard",
      "/requests",
      "/work-orders",
      "/installations",
      "/devices",
      "/dispatch",
      "/live-map",
      "/customers",
      "/assets",
      "/estimates",
      "/invoices",
      "/maintenance",
      "/reports",
      "/users",
      "/catalog",
      "/checklists",
      "/settings",
    ],
    DISPATCHER: [
      "/dashboard",
      "/requests",
      "/work-orders",
      "/installations",
      "/devices",
      "/dispatch",
      "/live-map",
      "/customers",
      "/assets",
      "/estimates",
      "/invoices",
    ],
    TECHNICIAN: ["/my-jobs"],
    GATE_STAFF: ["/nd/chat"],
  };
  return (
    allowedPaths[role]?.find((path) => {
      const permission = permissionForPage(path);
      return permission !== null && hasPermission(permissions, permission);
    }) ?? "/account"
  );
}
