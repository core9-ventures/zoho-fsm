import "server-only";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { Prisma } from "@prisma/client";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";
import { canWrite, isPortalAdmin } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { drillRows, sources, type BuilderData, type Widget } from "./builder";

/** The rows every source reads, for this person (transporter scope applied). */
export async function builderSources(user: CurrentUser) {
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const [checks, moves, audit, datasets] = await Promise.all([
    db.dataCheck.findMany({ select: { category: true, severity: true, plate: true, detail: true, vid: true } }),
    db.deviceMove.findMany({
      select: { at: true, serial: true, from: true, to: true, reason: true, vendor: true, byName: true, vid: true },
    }),
    db.auditLog.findMany({
      select: { createdAt: true, byName: true, entityType: true, action: true, label: true, entityId: true },
      orderBy: { createdAt: "desc" },
      take: 20_000,
    }),
    db.dataset.findMany({ select: { id: true, name: true, cols: true, rows: true } }),
  ]);
  const data: BuilderData = {
    today: fleet.today,
    fleet: fleet.fVehicles,
    allVehicles: fleet.vehicles.filter((v) => !fleet.scope.length || fleet.scope.includes(v.transporter || "(none)")),
    records: fleet.fRecords,
    devices: fleet.fDevices,
    vmap: fleet.vmap,
    checks: checks.filter((c) => !c.vid || fleet.vOk(c.vid)),
    moves: moves.filter((m) => fleet.vOk(m.vid)),
    audit,
    datasets: datasets.map((d) => ({
      id: d.id,
      name: d.name,
      cols: d.cols as { n: string; t: string }[],
      rows: d.rows as unknown[][],
    })),
  };
  return { today: fleet.today, sources: sources(data) };
}

/** Screens this person sees: shared ones, and their own (legacy builder.js boards: shared + data/users/<uid>/boards). */
export const listBoards = (db: AppDb, user: CurrentUser) =>
  db.board.findMany({ where: { OR: [{ ownerId: null }, { ownerId: user.id }] }, orderBy: { createdAt: "asc" } });

async function getBoard(db: AppDb, user: CurrentUser, code: string) {
  const b = await db.board.findFirst({ where: { code, OR: [{ ownerId: null }, { ownerId: user.id }] } });
  if (!b) throw new NotFoundError("Screen", code);
  // Shared screens are edited by people who can write; personal ones only by their owner.
  if (b.ownerId === null ? !canWrite(user) : b.ownerId !== user.id)
    throw new ForbiddenError("You cannot change this screen.");
  return b;
}

export const boardsService = {
  async create(db: AppDb, user: CurrentUser, name: string, shared: boolean) {
    if (shared && !canWrite(user)) throw new ForbiddenError("You cannot add shared screens.");
    return withAuditNote({ action: "Added a screen", label: name, byName: user.fullName }, () =>
      db.board.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          code: `b-${randomUUID().slice(0, 8)}`,
          name,
          ownerId: shared ? null : user.id,
          widgets: [],
        },
      }),
    );
  },
  async rename(db: AppDb, user: CurrentUser, code: string, name: string) {
    const b = await getBoard(db, user, code);
    return withAuditNote({ action: "Renamed a screen", label: name, byName: user.fullName }, () =>
      db.board.update({ where: { id: b.id }, data: { name } }),
    );
  },
  async remove(db: AppDb, user: CurrentUser, code: string) {
    const b = await getBoard(db, user, code);
    return withAuditNote({ action: "Deleted a screen", label: b.name, byName: user.fullName }, () =>
      db.board.delete({ where: { id: b.id } }),
    );
  },
  async setWidgets(db: AppDb, user: CurrentUser, code: string, widgets: Widget[]) {
    const b = await getBoard(db, user, code);
    return withAuditNote({ action: "Updated a screen", label: b.name, byName: user.fullName }, () =>
      db.board.update({ where: { id: b.id }, data: { widgets: widgets as unknown as Prisma.InputJsonValue } }),
    );
  },

  /** Remove an uploaded data file; widgets that used it show "data source was removed". */
  async removeDataset(db: AppDb, user: CurrentUser, id: string) {
    if (!isPortalAdmin(user) && !canWrite(user)) throw new ForbiddenError();
    const d = await db.dataset.findFirst({ where: { id }, select: { id: true, name: true } });
    if (!d) throw new NotFoundError("Data file", id);
    return withAuditNote({ action: "Deleted a data file", label: d.name, byName: user.fullName }, () =>
      db.dataset.delete({ where: { id: d.id } }),
    );
  },

  /** Upload an Excel or CSV file as a data source (legacy builder.js:361-373: ≤ 20,000 rows, ≤ 60 columns). */
  async uploadDataset(db: AppDb, user: CurrentUser, file: File) {
    if (!isPortalAdmin(user) && !canWrite(user)) throw new ForbiddenError();
    const buf = Buffer.from(await file.arrayBuffer());
    let table: unknown[][] = [];
    if (/\.csv$/i.test(file.name)) {
      table = parseCsv(buf.toString("utf8"));
    } else {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
      const ws = wb.worksheets[0];
      ws?.eachRow((row) =>
        table.push(
          (row.values as unknown[])
            .slice(1)
            .map((v) =>
              v instanceof Date
                ? v.toISOString().slice(0, 10)
                : v && typeof v === "object" && "text" in v
                  ? (v as { text: string }).text
                  : v,
            ),
        ),
      );
    }
    const [head, ...rows] = table;
    if (!head?.length) throw new BadRequestError("The file has no header row.");
    if (rows.length > 20_000 || head.length > 60)
      throw new BadRequestError("Files are limited to 20,000 rows and 60 columns.");
    const cols = head.map((n, i) => {
      const vals = rows.map((r) => r[i]).filter((v) => v !== "" && v != null);
      const t =
        vals.length && vals.every((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v)))
          ? "date"
          : vals.length && vals.every((v) => !Number.isNaN(Number(v)))
            ? "num"
            : "text";
      return { n: String(n ?? `Column ${i + 1}`), t };
    });
    return withAuditNote({ action: "Uploaded a data file", label: file.name, byName: user.fullName }, () =>
      db.dataset.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          name: file.name.replace(/\.(xlsx|csv)$/i, ""),
          file: file.name,
          cols,
          rows: rows as Prisma.InputJsonValue,
          rowCount: rows.length,
        },
      }),
    );
  },
};

/** Minimal RFC 4180 CSV reader (quotes, escaped quotes, newlines in quotes). */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out.filter((r) => r.some((x) => x !== ""));
}

/** Where a drilled row opens (legacy src.open): vehicles, records and devices have their own pages. */
const OPEN: Record<string, (r: Record<string, unknown>) => string> = {
  fleet: (r) => `/ds/fleet/${encodeURIComponent(String(r.id))}`,
  allveh: (r) => `/ds/fleet/${encodeURIComponent(String(r.id))}`,
  records: (r) => `/ds/records/${encodeURIComponent(String(r.id))}`,
  devices: (r) => `/ds/devices/${encodeURIComponent(String(r.serial))}`,
};

/**
 * The rows behind a figure on a screen this person can see (legacy builder.js drill-through). Null when the screen or
 * widget does not exist or is hidden for this person.
 */
export async function loadDrill(user: CurrentUser, code: string, wid: string, g?: string, g2?: string) {
  const b = (await listBoards(dbFor(user), user)).find((x) => x.code === code);
  const w = ((b?.widgets ?? []) as unknown as Widget[]).find((x) => x.id === wid);
  if (!b || !w || user.hiddenWidgets.includes(w.id)) return null;
  const { sources: all, today } = await builderSources(user);
  const d = drillRows(w, all, today, g, g2);
  if (!d) return null;
  const open = OPEN[w.src];
  return {
    board: { code: b.code, name: b.name },
    ...d,
    rows: d.rows.map((x) => ({ cells: x.cells.map((c) => (c == null ? "" : String(c))), href: open?.(x.row) })),
  };
}
