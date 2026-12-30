/**
 * Pure argument rewriting for the DriveSense (ds-job) tenant extension (no Prisma client here, so it is unit-testable).
 * ds-job's lib/db-scope.ts ported onto FSM's schema:
 *
 * - every FSM-tenant model and every ds-job table is scoped to the company (FSM row level security does the same);
 * - ds-job's per-client tables are also scoped to the client being worked in (`customerId`, an FSM Customer id);
 * - the Customer model itself is limited to that one client (ds-job: Client → id = clientId);
 * - soft delete, created/updated stamps, and the fleet limit (ds-job did that with RLS policies, FSM's database does
 *   not have them, so it is applied here as extra where-clauses; see `fleetWhere`).
 *
 * Model names are FSM's: ServiceRecord (ds-job Record), CustomerSetting (ClientSetting), Customer (Client).
 */
import { TENANT_MODELS as FSM_TENANT_MODELS, SOFT_DELETE_MODELS as FSM_SOFT_DELETE } from "@/lib/db-scope";
import { statusFromStage } from "./devices-map";
import { AUDITED_MODELS as FSM_AUDITED } from "@/lib/db-scope";

export type DbContext =
  /**
   * `customerId`: the client (FSM Customer) being worked in. `fleets`: the fleet types the caller is limited to;
   * null = no limit (Core9 staff, jobs), [] = none at all.
   * `customerIds`: "All clients". Reads cover all of these; nothing that belongs to a client can be written.
   */
  | {
      kind: "tenant";
      companyId: string;
      customerId: string;
      customerIds?: readonly string[];
      userId: string | null;
      fleets: readonly string[] | null;
    }
  | { kind: "system"; userId: string | null; reason: string };

/** ds-job's tables (all carry companyId). */
export const DS_TABLES = [
  "CustomerSetting",
  "Transporter",
  "Vehicle",
  "DeviceMove",
  "LifecycleEvent",
  "ServiceRecord",
  "Ticket",
  "DataCheck",
  "Correction",
  "DeliveryNote",
  "Board",
  "Dataset",
] as const;

/** Rows that belong to one company (non-null or always-scoped companyId). */
export const COMPANY_MODELS = new Set<string>([...FSM_TENANT_MODELS, ...DS_TABLES, "StaffName", "LoginLog", "AccessRequest"]);

/** Rows that belong to one ds-job client: scoped by customerId (ds-job: clientId). */
export const CUSTOMER_MODELS = new Set<string>([
  ...DS_TABLES,
  "Device",
  "Attachment",
  "Invoice",
  // nullable customerId, but always scoped for tenant callers:
  "AuditLog",
]);

/** Models with a deletedAt column (delete = soft delete, reads hide deleted rows). */
export const SOFT_DELETE_MODELS = new Set<string>([...FSM_SOFT_DELETE, ...DS_TABLES]);

/** Models with createdById/updatedById columns. */
const STAMPED_MODELS = SOFT_DELETE_MODELS;

/** Writes to these are recorded in AuditLog (FSM's list plus ds-job's). */
export const AUDITED_MODELS = new Set<string>([
  ...FSM_AUDITED,
  "CustomerSetting",
  "Transporter",
  "Vehicle",
  "Device",
  "DeviceMove",
  "ServiceRecord",
  "Attachment",
  "Ticket",
  "Correction",
  "Invoice",
  "InvoiceLine",
  "DeliveryNote",
  "Board",
  "Dataset",
  "User",
]);

/** AuditLog.entityType keeps ds-job's model names, so imported history and the Activity log read the same. */
export const AUDIT_ENTITY: Record<string, string> = {
  ServiceRecord: "Record",
  Customer: "Client",
  CustomerSetting: "ClientSetting",
};

/** Stands for vehicles with no fleet type in the register (same as client-access NO_FLEET). */
const NO_FLEET = "(none)";

/**
 * What the fleet limit needs to know, read once per db client (ds-job: RLS subqueries on Vehicle and Record).
 * Codes/ids are of the vehicles and visits the caller may see.
 */
export type FleetScope = { vehicleIds: string[]; vehicleCodes: string[]; transporters: string[]; recordIds: string[]; recordCodes: string[] };

/** Models the fleet limit applies to (ds-job migration fleet_access). */
export const FLEET_MODELS = new Set<string>([
  "Vehicle",
  "LifecycleEvent",
  "Ticket",
  "DataCheck",
  "ServiceRecord",
  "Transporter",
  "Device",
  "DeviceMove",
  "Correction",
  "Attachment",
  "DeliveryNote",
  "AuditLog",
  "Dataset",
  "Invoice",
  "InvoiceLine",
]);

/** Models whose fleet filter needs the visible vehicles/visits looked up first. */
export const FLEET_LOOKUP_MODELS = new Set<string>([
  "LifecycleEvent",
  "Ticket",
  "DataCheck",
  "ServiceRecord",
  "Transporter",
  "Device",
  "DeviceMove",
  "Correction",
  "Attachment",
]);

/** The Vehicle filter for a fleet list. */
export function vehicleFleetWhere(fleets: readonly string[]): Record<string, unknown> {
  const or: Record<string, unknown>[] = [{ fleet: { in: fleets.filter((f) => f !== NO_FLEET) } }];
  if (fleets.includes(NO_FLEET)) or.push({ fleet: null }, { fleet: "" });
  return { OR: or };
}

/** The extra where-clause of the fleet limit; null = no limit. */
export function fleetWhere(model: string, ctx: DbContext, scope: FleetScope | null): Record<string, unknown> | null {
  if (ctx.kind !== "tenant" || ctx.fleets === null || !FLEET_MODELS.has(model)) return null;
  const me = ctx.userId ?? "__nobody__";
  const s = scope ?? { vehicleIds: [], vehicleCodes: [], transporters: [], recordIds: [], recordCodes: [] };
  const vid = { vid: { in: s.vehicleCodes } };
  switch (model) {
    case "Vehicle":
      return vehicleFleetWhere(ctx.fleets);
    case "LifecycleEvent":
    case "Ticket":
    case "DataCheck":
      return vid;
    case "ServiceRecord":
      // A draft visit with no vehicle chosen yet is the writer's own.
      return { OR: [vid, { vid: null, createdById: me }] };
    case "Transporter":
      return { OR: [{ createdById: me }, { name: { in: s.transporters } }] };
    case "Device":
      return { OR: [vid, { updatedById: me }] };
    case "DeviceMove":
      return { OR: [vid, { createdById: me }] };
    case "Correction":
      return { recordCode: { in: s.recordCodes } };
    case "Attachment":
      return {
        OR: [
          { entityType: "BRAND" },
          { createdById: me },
          { entityType: { in: ["RECORD", "SDF"] }, entityId: { in: s.recordIds } },
          { entityType: "VEHICLE_PICTURE", entityId: { in: s.vehicleIds } },
        ],
      };
    case "DeliveryNote":
    case "Dataset":
      return { createdById: me };
    case "AuditLog":
      return { userId: me };
    default:
      // Invoice, InvoiceLine: no billing for a fleet-limited person.
      return { id: { in: [] } };
  }
}

const READ_OPS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);
const SCOPED_WRITE_OPS = new Set(["update", "updateMany", "updateManyAndReturn", "delete", "deleteMany", "upsert"]);

type Args = Record<string, unknown> & { where?: Record<string, unknown>; data?: unknown };

export function isTenantModel(model: string) {
  return COMPANY_MODELS.has(model) || model === "Company";
}

/** The where-clause additions for this model in this context. */
export function scopeWhere(
  model: string,
  ctx: DbContext,
  where: Record<string, unknown> | undefined,
  fleets: FleetScope | null = null,
) {
  const next: Record<string, unknown> = { ...(where ?? {}) };
  if (ctx.kind === "tenant") {
    if (model === "Company") next.id = ctx.companyId;
    else if (COMPANY_MODELS.has(model)) next.companyId = ctx.companyId;
    // One client's settings (names, rates, billing stamps) never speak for all of them: the defaults apply.
    const client = !ctx.customerIds ? ctx.customerId : { in: model === "CustomerSetting" ? [] : [...ctx.customerIds] };
    if (model === "Customer") next.id = client;
    else if (CUSTOMER_MODELS.has(model)) next.customerId = client;
    const extra = fleetWhere(model, ctx, fleets);
    if (extra) next.AND = [...(next.AND === undefined ? [] : Array.isArray(next.AND) ? next.AND : [next.AND]), extra];
  }
  if (SOFT_DELETE_MODELS.has(model) && !("deletedAt" in next)) next.deletedAt = null;
  return next;
}

function stampCreate(model: string, ctx: DbContext, data: unknown): unknown {
  if (Array.isArray(data)) return data.map((d) => stampCreate(model, ctx, d));
  if (!data || typeof data !== "object") return data;
  const row = { ...(data as Record<string, unknown>) };

  if (ctx.kind === "tenant") {
    if (COMPANY_MODELS.has(model)) {
      // A relation-style connect is not allowed for tenant callers: always our company and client.
      if ("company" in row) delete row.company;
      if (row.companyId !== undefined && row.companyId !== ctx.companyId) throw new CrossTenantWriteError(model);
      row.companyId = ctx.companyId;
    }
    if (CUSTOMER_MODELS.has(model)) {
      if ("customer" in row) delete row.customer;
      if (row.customerId !== undefined && row.customerId !== null && row.customerId !== ctx.customerId)
        throw new CrossTenantWriteError(model);
      row.customerId = ctx.customerId;
    }
    if (model === "Vehicle" && ctx.fleets !== null) {
      const fleet = typeof row.fleet === "string" && row.fleet ? row.fleet : NO_FLEET;
      if (!ctx.fleets.includes(fleet)) throw new OutsideFleetsError();
    }
  }
  if (STAMPED_MODELS.has(model)) {
    row.createdById ??= ctx.userId;
    row.updatedById ??= ctx.userId;
  }
  withDeviceStatus(model, row);
  return row;
}

function stampUpdate(model: string, ctx: DbContext, data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const row = { ...(data as Record<string, unknown>) };
  if (ctx.kind === "tenant") {
    if (COMPANY_MODELS.has(model) && "companyId" in row && row.companyId !== ctx.companyId)
      throw new CrossTenantWriteError(model);
    if (CUSTOMER_MODELS.has(model) && "customerId" in row && row.customerId !== ctx.customerId)
      throw new CrossTenantWriteError(model);
    if (model === "Vehicle" && ctx.fleets !== null && "fleet" in row) {
      const fleet = typeof row.fleet === "string" && row.fleet ? row.fleet : NO_FLEET;
      if (!ctx.fleets.includes(fleet)) throw new OutsideFleetsError();
    }
  }
  if (STAMPED_MODELS.has(model)) row.updatedById = ctx.userId;
  withDeviceStatus(model, row);
  return row;
}

/** A Device write that sets a stage also sets FSM's status from it (unless the caller set the status itself). */
function withDeviceStatus(model: string, row: Record<string, unknown>) {
  if (model === "Device" && typeof row.stage === "string" && !("status" in row)) row.status = statusFromStage(row.stage);
}

export class CrossTenantWriteError extends Error {
  constructor(model: string) {
    super(`Cross-tenant write blocked on ${model}.`);
    this.name = "CrossTenantWriteError";
  }
}

export class OutsideFleetsError extends Error {
  constructor() {
    super("This is outside the fleets assigned to you.");
    this.name = "OutsideFleetsError";
  }
}

export class PickClientError extends Error {
  constructor() {
    super("You are looking at all clients. Pick one client at the top first, then make the change.");
    this.name = "PickClientError";
  }
}

export type RewrittenOp = { operation: string; args: Args };

/**
 * Rewrites one model operation. `delete`/`deleteMany` on soft-delete models become `update`/`updateMany` that set
 * deletedAt. `fleets` is the caller's fleet scope (null when there is no limit or the model needs no lookup).
 */
export function rewriteOperation(
  model: string,
  operation: string,
  rawArgs: unknown,
  ctx: DbContext,
  fleets: FleetScope | null = null,
): RewrittenOp {
  const args: Args = { ...((rawArgs as Args | undefined) ?? {}) };

  if (READ_OPS.has(operation)) {
    args.where = scopeWhere(model, ctx, args.where, fleets);
    return { operation, args };
  }

  if (ctx.kind === "tenant" && ctx.customerIds && (model === "Customer" || CUSTOMER_MODELS.has(model)))
    throw new PickClientError();

  if (operation === "create" || operation === "createMany" || operation === "createManyAndReturn") {
    args.data = stampCreate(model, ctx, args.data);
    return { operation, args };
  }

  if (SCOPED_WRITE_OPS.has(operation)) {
    args.where = scopeWhere(model, ctx, args.where, fleets);

    if (operation === "upsert") {
      const upsert = args as Args & { create?: unknown; update?: unknown };
      upsert.create = stampCreate(model, ctx, upsert.create);
      upsert.update = stampUpdate(model, ctx, upsert.update);
      return { operation, args: upsert };
    }

    if ((operation === "delete" || operation === "deleteMany") && SOFT_DELETE_MODELS.has(model)) {
      const data: Record<string, unknown> = { deletedAt: new Date() };
      if (STAMPED_MODELS.has(model)) data.updatedById = ctx.userId;
      return { operation: operation === "delete" ? "update" : "updateMany", args: { where: args.where, data } };
    }

    if (operation.startsWith("update")) args.data = stampUpdate(model, ctx, args.data);
    return { operation, args };
  }

  return { operation, args };
}

/** Values safe to store in AuditLog (no secrets; Decimal/Date → JSON). */
export function auditSnapshot(value: unknown): unknown {
  if (value == null) return null;
  const plain = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  if (plain && typeof plain === "object") delete plain.passwordHash;
  return plain;
}
