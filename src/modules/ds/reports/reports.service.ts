import "server-only";
import ExcelJS from "exceljs";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { loadFleet } from "@/modules/ds/fleet";
import { reportData, type Cell, type RecordFacts, type ReportKey } from "./reports";

/** Everything reportData() needs for this person (transporter scope applied). */
export async function reportInput(user: CurrentUser) {
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const [moves, cats, recs] = await Promise.all([
    db.deviceMove.findMany({ select: { serial: true, at: true, from: true, to: true, vid: true, vendor: true } }),
    db.attachment.findMany({ where: { entityType: "RECORD" }, select: { entityId: true, category: true } }),
    db.serviceRecord.findMany({
      where: { status: "Submitted" },
      select: { id: true, code: true, checks: true, sig: true, hwCheck: true, extra: true },
    }),
  ]);
  const catsById = new Map<string, string[]>();
  for (const c of cats)
    (catsById.get(c.entityId) ?? catsById.set(c.entityId, []).get(c.entityId)!).push(c.category ?? "");
  const facts = new Map<string, RecordFacts>();
  for (const r of recs) {
    const missing = ((r.extra as { evidenceMissing?: { cat?: string }[] })?.evidenceMissing ?? []).map(
      (e) => e.cat ?? "",
    );
    const sig = (r.sig ?? {}) as { tech?: string; customer?: string };
    facts.set(r.code, {
      cats: [...(catsById.get(r.id) ?? []), ...missing],
      checks: Object.values((r.checks ?? {}) as Record<string, boolean>).filter(Boolean).length,
      signed: !!(sig.tech && sig.customer),
      hwCheck: (r.hwCheck ?? {}) as Record<string, string>,
    });
  }
  return {
    today: fleet.today,
    vehicles: fleet.fVehicles,
    records: fleet.fRecords,
    devices: fleet.fDevices,
    cases: fleet.fCases,
    moves: moves.filter((m) => fleet.vOk(m.vid)).map((m) => ({ ...m, at: m.at.getTime() })),
    dmap: fleet.dmap,
    vmap: fleet.vmap,
    facts,
  };
}

export async function buildReport(user: CurrentUser, key: ReportKey) {
  return reportData(key, await reportInput(user));
}

/** CSV with the old portal's quoting (legacy pdf.js:63). */
export function toCsv(head: string[], rows: Cell[][]) {
  const cell = (x: Cell) => {
    const s = String(x ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}

export async function toXlsx(title: string, head: string[], rows: Cell[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 30).replace(/[\\/?*[\]:]/g, ""));
  ws.addRow(head).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c, i) => (c.width = Math.max(10, Math.min(40, String(head[i] ?? "").length + 4))));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
