/**
 * Shared plumbing for the ds-job (DriveSense service portal) import: the two databases, the client → customer and
 * user maps, the report and the "sync by id" helper every table uses.
 *
 * Rules (see the merger plan):
 *  - Rows of ds-job's own tables keep their ds-job id as the FSM id, so a second run only adds or updates.
 *  - Rows that go into FSM tables that already hold FSM data (Customer, User, Device) are matched by `legacyId`,
 *    then by their natural key (customer name / email / serial), and never get a ds-job id.
 *  - Nothing is written unless `ctx.write` is true (the --write flag). A dry run reads FSM to count what would change.
 */
import { PrismaClient } from "@prisma/client";

export type Counts = { create: number; update: number; same: number; skip: number };

export class Report {
  readonly tables = new Map<string, Counts>();
  readonly clashes: { table: string; detail: string }[] = [];
  readonly problems: { table: string; detail: string }[] = [];

  count(table: string, kind: keyof Counts, n = 1) {
    const c = this.tables.get(table) ?? { create: 0, update: 0, same: 0, skip: 0 };
    c[kind] += n;
    this.tables.set(table, c);
  }
  /** The same thing exists in both portals or twice in ds-job (newest event wins; listed for a person to check). */
  clash(table: string, detail: string) {
    this.clashes.push({ table, detail });
  }
  /** A row that could not be moved. */
  problem(table: string, detail: string) {
    this.problems.push({ table, detail });
  }
  print(write: boolean) {
    console.log(`\n${write ? "IMPORTED" : "DRY RUN (nothing written)"}\n`);
    const rows = [...this.tables].map(([t, c]) => ({ table: t, ...c }));
    console.table(rows);
    const list = (title: string, items: { table: string; detail: string }[]) => {
      if (!items.length) return;
      console.log(`\n${title}: ${items.length}`);
      for (const i of items.slice(0, 50)) console.log(`  [${i.table}] ${i.detail}`);
      if (items.length > 50) console.log(`  ... and ${items.length - 50} more`);
    };
    list("Clashes to check", this.clashes);
    list("Rows not moved", this.problems);
  }
}

export type Ctx = {
  /** When this run started: the mark on every row moved in from the old portal. */
  importedAt: Date;
  /** ds-job's database (read only). */
  src: PrismaClient;
  /** FSM's database, as the owner (row level security does not apply). */
  dst: PrismaClient;
  /** Core9's company in FSM: owner of every moved row. */
  companyId: string;
  write: boolean;
  /** Only these ds-job client ids (empty = all). */
  onlyClients: string[];
  report: Report;
  /** ds-job client id (ul, al, …) → FSM customer id. Filled by importCustomers. */
  customers: Map<string, string>;
  /** ds-job user id → FSM user id. Filled by importUsers. */
  users: Map<string, string>;
  /** ds-job device id → FSM device id. Filled by importDevices. */
  devices: Map<string, string>;
  /** Folder that holds ds-job's uploaded files (DSJOB_UPLOAD_DIR); null = files are not copied. */
  srcUploadDir: string | null;
  /** FSM's UPLOAD_DIR. */
  dstUploadDir: string;
};

/** Every row of a ds-job table (deleted ones too: deletedAt is moved as it is). */
export async function rows<T = Record<string, unknown>>(ctx: Ctx, table: string, where = ""): Promise<T[]> {
  return ctx.src.$queryRawUnsafe<T[]>(`SELECT * FROM "${table}" ${where}`);
}

/** Rows of a client-owned ds-job table, limited to --client when given. */
export async function clientRows<T extends { clientId: string }>(ctx: Ctx, table: string): Promise<T[]> {
  const all = await rows<T>(ctx, table, `ORDER BY "createdAt" ASC`);
  return all.filter((r) => wanted(ctx, r.clientId));
}

export const wanted = (ctx: Ctx, clientId: string) => ctx.onlyClients.length === 0 || ctx.onlyClients.includes(clientId);

/** The FSM customer of a ds-job client; null (and a problem noted) when the client was not moved. */
export function customerOf(ctx: Ctx, table: string, clientId: string, what: string): string | null {
  const id = ctx.customers.get(clientId);
  if (!id) ctx.report.problem(table, `${what}: client "${clientId}" has no FSM customer`);
  return id ?? null;
}

/** A delegate of one FSM model, enough for syncById. */
type Delegate = {
  findMany(args: { where: { id: { in: string[] } }; select: { id: true; updatedAt?: true } }): Promise<{ id: string; updatedAt?: Date }[]>;
  createMany(args: { data: Record<string, unknown>[]; skipDuplicates?: boolean }): Promise<{ count: number }>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
};

/**
 * Writes rows that keep their ds-job id: missing ones are created (in chunks), ones already in FSM are updated only
 * when ds-job's copy is newer (`updatedAt`). Counts everything in the report; in a dry run it only counts.
 * `data` must include `id` and, for tables that have it, `updatedAt`. Rows with `importedAt` are marked as old data:
 * the first import's time is kept, and rows moved in before the mark existed get it now.
 */
export async function syncById(ctx: Ctx, table: string, delegate: unknown, data: Record<string, unknown>[], hasUpdatedAt = true) {
  const d = delegate as Delegate;
  const existing = new Map<string, Date | undefined>();
  for (const part of chunks(data.map((r) => r.id as string), 1000)) {
    const found = await d.findMany({ where: { id: { in: part } }, select: hasUpdatedAt ? { id: true, updatedAt: true } : { id: true } });
    for (const f of found) existing.set(f.id, f.updatedAt);
  }
  const fresh = data.filter((r) => !existing.has(r.id as string));
  const newer = data.filter((r) => {
    if (!existing.has(r.id as string)) return false;
    if (!hasUpdatedAt) return false;
    const mine = existing.get(r.id as string);
    const theirs = r.updatedAt as Date | undefined;
    return !!theirs && (!mine || theirs.getTime() > mine.getTime());
  });
  ctx.report.count(table, "create", fresh.length);
  ctx.report.count(table, "update", newer.length);
  ctx.report.count(table, "same", data.length - fresh.length - newer.length);
  if (!ctx.write) return;
  for (const part of chunks(fresh, 500)) await d.createMany({ data: part, skipDuplicates: true });
  for (const r of newer) {
    const { id, importedAt: _first, ...rest } = r;
    void _first;
    await d.update({ where: { id: id as string }, data: rest });
  }
  if (data.some((r) => "importedAt" in r))
    // Plain SQL, so the row's own "last changed" time stays: marking it is not a change.
    for (const part of chunks([...existing.keys()], 1000))
      await ctx.dst.$executeRawUnsafe(
        `UPDATE "${table}" SET "importedAt" = $1 WHERE "id" = ANY($2) AND "importedAt" IS NULL`,
        ctx.importedAt,
        part,
      );
}

export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** The common tail every ds-job table has, ready for FSM. `createdById`/`updatedById` are mapped to FSM users. */
export function stamps(ctx: Ctx, r: { createdAt: Date; updatedAt: Date; deletedAt: Date | null; createdById?: string | null; updatedById?: string | null }) {
  return {
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
    createdById: r.createdById ? (ctx.users.get(r.createdById) ?? null) : null,
    updatedById: r.updatedById ? (ctx.users.get(r.updatedById) ?? null) : null,
  };
}

/** Compares serials, plates and codes without spaces, dashes or capital letters. */
export const compact = (v: string | null | undefined) => (v ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
