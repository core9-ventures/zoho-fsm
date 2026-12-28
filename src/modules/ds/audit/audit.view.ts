/**
 * Turns AuditLog rows into what the Activity log shows (legacy activity.js). Rows come from two places:
 * imported history (label, action, changes[] already set) and this app's automatic audit (before/after snapshots).
 * Pure.
 */
type Json = Record<string, unknown> | null;

export type AuditRow = {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  label: string | null;
  reason: string | null;
  changes: unknown;
  before: unknown;
  after: unknown;
  userId: string | null;
  byName: string | null;
  device: string | null;
  createdAt: Date;
};

export type Change = { field: string; from: string; to: string };
export type ActivityItem = {
  id: string;
  at: Date;
  who: string;
  area: string;
  action: string;
  label: string;
  href?: string;
  changes: Change[];
  reason: string;
  device: string;
};

/** Bookkeeping fields that are never worth showing as a change. */
const SKIP = new Set(["id", "customerId", "createdAt", "createdById", "updatedAt", "updatedById", "deletedAt", "extra"]);
/** Big values shown as "updated" (legacy forms.js:177: evidence and signatures). */
const OPAQUE = new Set(["sig", "evidence", "gps", "value"]);
const show = (v: unknown) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function diff(before: Json, after: Json): Change[] {
  if (!before || !after) return [];
  const out: Change[] = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (SKIP.has(k)) continue;
    const a = show(before[k]);
    const b = show(after[k]);
    if (a !== b)
      out.push(OPAQUE.has(k) ? { field: k, from: a ? "…" : "", to: "updated" } : { field: k, from: a, to: b });
  }
  return out;
}

const ACTION_WORD: Record<string, string> = { CREATE: "added", UPDATE: "changed", DELETE: "archived" };
/** Prisma model names → the old portal's area names. */
const AREA: Record<string, string> = {
  DeviceMove: "Device",
  ClientSetting: "Config",
  Board: "Dashboard",
  Attachment: "Record",
  VehicleMove: "Vehicle",
};

/** A many-row write (updateMany…) is audited as {where} → {count}: raw query JSON, nothing a person can read. */
const isBulk = (a: AuditRow) =>
  !!a.before &&
  typeof a.before === "object" &&
  "where" in (a.before as object) &&
  !!a.after &&
  "count" in (a.after as object);

export function toActivity(a: AuditRow, names: Map<string, string>): ActivityItem {
  const after = (a.after ?? a.before ?? null) as Json;
  const area = AREA[a.entityType] ?? a.entityType;
  const label =
    a.label ??
    (after
      ? String(
          after.plate ?? after.serial ?? after.code ?? after.no ?? after.name ?? after.email ?? after.key ?? a.entityId,
        )
      : a.entityId);
  const changes = Array.isArray(a.changes)
    ? (a.changes as { field: string; from: unknown; to: unknown }[]).map((c) => ({
        field: c.field,
        from: show(c.from),
        to: show(c.to),
      }))
    : a.before && a.after && !isBulk(a)
      ? diff(a.before as Json, a.after as Json)
      : [];
  const code = after ? String(after.code ?? after.serial ?? "") : "";
  const href =
    area === "Vehicle" && code
      ? `/ds/fleet/${encodeURIComponent(code)}`
      : area === "Device" && code
        ? `/ds/devices/${encodeURIComponent(code)}`
        : area === "Record" && code
          ? `/ds/records/${encodeURIComponent(code)}`
          : undefined;
  return {
    id: a.id,
    at: a.createdAt,
    who: (a.userId && names.get(a.userId)) || a.byName || "Team member",
    area,
    action: ACTION_WORD[a.action] ?? a.action,
    label,
    href,
    changes,
    reason: a.reason ?? "",
    device: a.device ?? "",
  };
}
