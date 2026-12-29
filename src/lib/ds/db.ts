import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma } from "@prisma/client";
import { prismaBase } from "@/lib/db";
import {
  AUDIT_ENTITY,
  AUDITED_MODELS,
  auditSnapshot,
  CrossTenantWriteError,
  FLEET_LOOKUP_MODELS,
  OutsideFleetsError,
  PickClientError,
  rewriteOperation,
  scopeWhere,
  vehicleFleetWhere,
  type DbContext,
  type FleetScope,
} from "./db-scope";
import { ForbiddenError } from "./errors";

export type { DbContext } from "./db-scope";
export { prismaBase };

/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma delegates are addressed by model name at runtime. */

/**
 * ds-job's lib/db.ts ported onto FSM's Prisma client (one PrismaClient per process: FSM's `prismaBase`).
 *
 * Every query runs in a transaction with FSM's row level security settings (app.company_id / app.bypass_rls, like
 * FSM's createDb), plus the ds-job settings app.customer_id, app.fleets and app.user_id (read by nothing yet: they are
 * there for a later fleet_access migration). Scoping by client, soft delete, stamps, the fleet limit and the audit
 * trail are done here (see db-scope.ts).
 */
type Tx = Prisma.TransactionClient;

/** The interactive transaction a `$withTx` call is running in (per async call chain). */
const txStore = new AsyncLocalStorage<{ tx: Tx; ctx: DbContext }>();

/**
 * The portal's own words for the next audited writes (old portal: audit(entity, id, label, action, changes, reason)).
 * Without a note the audit says CREATE / UPDATE / DELETE and the Activity log works out the changed fields itself.
 */
export type AuditNote = {
  action?: string;
  label?: string;
  reason?: string;
  byName?: string;
  device?: string;
  /** System bookkeeping (e.g. "last sync" summaries): the write is not audited. */
  skip?: boolean;
};
const noteStore = new AsyncLocalStorage<AuditNote>();
/**
 * Run `fn` with an audit note on every audited write it makes (nested notes replace outer ones).
 * Prisma queries are lazy (they run when awaited), so `fn`'s result is awaited inside the note.
 */
export const withAuditNote = <T>(note: AuditNote, fn: () => PromiseLike<T>): Promise<T> =>
  noteStore.run(note, async () => await fn());

const delegateOf = (tx: Tx, model: string) => (tx as any)[model.charAt(0).toLowerCase() + model.slice(1)];

const FLEET_SEP = String.fromCharCode(31);

/** SET LOCAL the RLS settings for the current transaction. */
async function applyRlsContext(tx: Tx, ctx: DbContext) {
  const companyId = ctx.kind === "tenant" ? ctx.companyId : "";
  const customerId = ctx.kind === "tenant" ? ctx.customerId : "";
  const bypass = ctx.kind === "system" ? "on" : "off";
  // ds-job's app_fleets(): '' = no limit, else a separator before each fleet name.
  const fleets = ctx.kind === "tenant" && ctx.fleets ? FLEET_SEP + ctx.fleets.join(FLEET_SEP) : "";
  await tx.$executeRaw`SELECT set_config('app.company_id', ${companyId}, true), set_config('app.bypass_rls', ${bypass}, true),
    set_config('app.customer_id', ${customerId}, true), set_config('app.fleets', ${fleets}, true),
    set_config('app.user_id', ${ctx.userId ?? ""}, true)`;
}

function sameContext(a: DbContext, b: DbContext) {
  if (a.kind !== b.kind) return false;
  return a.kind === "tenant" && b.kind === "tenant"
    ? a.companyId === b.companyId && a.customerId === b.customerId
    : true;
}

/** Run fn inside a transaction with RLS context set — reusing the surrounding $withTx if any. */
async function inContext<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const current = txStore.getStore();
  if (current) {
    if (!sameContext(current.ctx, ctx)) throw new ForbiddenError("Mixed tenant contexts in one transaction.");
    return fn(current.tx);
  }
  return prismaBase.$transaction(async (tx) => {
    await applyRlsContext(tx, ctx);
    return fn(tx);
  });
}

const WRITE_OPS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);
const BULK_OPS = new Set(["createMany", "updateMany", "deleteMany", "createManyAndReturn", "updateManyAndReturn"]);

/** The vehicles and visits a fleet-limited caller may see (ds-job did this with RLS subqueries). */
async function loadFleetScope(tx: Tx, ctx: Extract<DbContext, { kind: "tenant" }>): Promise<FleetScope> {
  const base = { companyId: ctx.companyId, customerId: ctx.customerId, deletedAt: null };
  const vehicles = await tx.vehicle.findMany({
    where: { ...base, ...vehicleFleetWhere(ctx.fleets ?? []) },
    select: { id: true, code: true, transporter: true },
  });
  const vehicleCodes = vehicles.map((v) => v.code);
  const records = await tx.serviceRecord.findMany({
    where: {
      ...base,
      OR: [{ vid: { in: vehicleCodes } }, { vid: null, createdById: ctx.userId ?? "__nobody__" }],
    },
    select: { id: true, code: true },
  });
  return {
    vehicleIds: vehicles.map((v) => v.id),
    vehicleCodes,
    transporters: [...new Set(vehicles.map((v) => v.transporter).filter((t): t is string => !!t))],
    recordIds: records.map((r) => r.id),
    recordCodes: records.map((r) => r.code),
  };
}

/**
 * A Prisma client bound to one caller.
 * - tenant: every query is scoped to the company and the client (Prisma filter + FSM RLS by company), creates are
 *   stamped with companyId/customerId/createdById, delete = soft delete, writes are audited, the fleet limit applies.
 * - system: RLS bypass for login lookups, super-admin tools and background jobs. Use sparingly.
 *
 * Prisma's types still require `companyId`/`customerId` on create: pass `db.$dbContext()`'s values (the extension
 * verifies they match and rejects anything else). Nested writes are not rewritten: pass them on nested rows yourself.
 */
export function createDb(ctx: DbContext) {
  let fleetScope: Promise<FleetScope> | null = null;
  const fleetsFor = (model: string, tx: Tx): Promise<FleetScope | null> => {
    if (ctx.kind !== "tenant" || ctx.fleets === null || !FLEET_LOOKUP_MODELS.has(model)) return Promise.resolve(null);
    fleetScope ??= loadFleetScope(tx, ctx).catch((e) => {
      fleetScope = null;
      throw e;
    });
    return fleetScope;
  };

  return prismaBase.$extends({
    name: "ds-tenant-scope",
    client: {
      /** Run several operations atomically in this context (nested calls reuse the same transaction). */
      $withTx<T>(fn: () => Promise<T>): Promise<T> {
        if (txStore.getStore()) return fn();
        return prismaBase.$transaction(async (tx) => {
          await applyRlsContext(tx, ctx);
          return txStore.run({ tx, ctx }, fn);
        });
      },
      /** Raw SQL with RLS context set. Raw queries must still filter companyId, customerId and deletedAt themselves. */
      $rawInContext<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
        return inContext(ctx, fn);
      },
      $dbContext(): DbContext {
        return ctx;
      },
    },
    query: {
      $allModels: {
        async $allOperations({ model, operation, args }) {
          return inContext(ctx, async (tx) => {
            const fleets = await fleetsFor(model, tx);
            let rewritten;
            try {
              rewritten = rewriteOperation(model, operation, args, ctx, fleets);
            } catch (e) {
              if (e instanceof CrossTenantWriteError || e instanceof OutsideFleetsError || e instanceof PickClientError)
                throw new ForbiddenError(e.message);
              throw e;
            }

            const delegate = delegateOf(tx, model);
            const audited = AUDITED_MODELS.has(model) && WRITE_OPS.has(operation) && !noteStore.getStore()?.skip;

            let before: unknown = null;
            if (audited && (operation === "update" || operation === "delete" || operation === "upsert")) {
              before = await delegate.findFirst({ where: scopeWhere(model, ctx, (args as any)?.where, fleets) });
            }

            const result = await delegate[rewritten.operation](rewritten.args);

            // Live updates: tell open pages of this client that something changed (delivered on commit, so a
            // rolled-back change is never announced). See lib/ds/live.ts.
            if (WRITE_OPS.has(operation) && ctx.kind === "tenant")
              await tx.$executeRaw`SELECT pg_notify('portal_changes', ${ctx.customerId})`;

            if (audited) {
              const single = !BULK_OPS.has(operation);
              const entityId = single ? String((result as any)?.id ?? (before as any)?.id ?? "") : "*";
              const note = noteStore.getStore();
              await tx.auditLog.create({
                data: {
                  companyId:
                    ctx.kind === "tenant"
                      ? ctx.companyId
                      : ((result as any)?.companyId ?? (model === "Company" ? (result as any)?.id : null)),
                  customerId:
                    ctx.kind === "tenant"
                      ? ctx.customerIds
                        ? null
                        : ctx.customerId
                      : ((result as any)?.customerId ?? (model === "Customer" ? (result as any)?.id : null)),
                  entityType: AUDIT_ENTITY[model] ?? model,
                  entityId,
                  action:
                    note?.action ??
                    (operation.startsWith("create") ? "CREATE" : operation.startsWith("delete") ? "DELETE" : "UPDATE"),
                  label: note?.label ?? null,
                  reason: note?.reason || null,
                  byName: note?.byName ?? null,
                  device: note?.device ?? null,
                  before: (single
                    ? auditSnapshot(before)
                    : { where: auditSnapshot((args as any)?.where) }) as Prisma.InputJsonValue,
                  after: (single
                    ? auditSnapshot(result)
                    : { count: (result as any)?.count ?? null }) as Prisma.InputJsonValue,
                  userId: ctx.userId,
                },
              });
            }
            return result;
          });
        },
      },
    },
  });
}

export type AppDb = ReturnType<typeof createDb>;

/** The client a tenant context is for: an FSM Customer with ds-job data (ClientRef has both fields). */
export type ClientScope = { id: string; companyId: string; /** All clients: their Customer ids. */ ids?: readonly string[] };

/**
 * `fleets` is asked for every time, so no caller can forget the limit: `user.fleets`, or null for a background job.
 * ds-job took a client id here; pass the client ref (`user.client`) instead, it carries the company.
 */
export const tenantContext = (
  client: ClientScope,
  userId: string | null,
  fleets: readonly string[] | null,
): DbContext => ({
  kind: "tenant",
  companyId: client.companyId,
  customerId: client.id,
  ...(client.ids ? { customerIds: client.ids } : {}),
  userId,
  fleets,
});

export const systemContext = (reason: string, userId: string | null = null): DbContext => ({
  kind: "system",
  userId,
  reason,
});

/** System-context client (RLS bypass). Every caller states why — it shows up in code review. */
export function systemDb(reason: string, userId: string | null = null) {
  return createDb(systemContext(reason, userId));
}

/**
 * A plain transaction with RLS bypassed, for Super-Admin tools that write across clients in one go (the DriveSense
 * file upload). The caller checks access first and states why, as for systemDb.
 */
export function systemTx<T>(reason: string, userId: string | null, fn: (tx: Tx) => Promise<T>) {
  return prismaBase.$transaction(
    async (tx) => {
      await applyRlsContext(tx, systemContext(reason, userId));
      return fn(tx);
    },
    { timeout: 300_000, maxWait: 10_000 },
  );
}
