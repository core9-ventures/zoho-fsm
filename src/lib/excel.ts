import "server-only";
import ExcelJS from "exceljs";
import { BadRequestError } from "./errors";
import { EXCEL_MAX_BYTES, EXCEL_MAX_ROWS, XLSX_MIME } from "./excel-import";

/** A cell as the text the person sees (numbers, rich text, formulas and dates included). */
export function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("").trim();
    if ("result" in v && v.result != null) return cellText(v.result as ExcelJS.CellValue);
    if ("text" in v && typeof v.text === "string") return v.text.trim();
  }
  return "";
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A date typed or formatted in Excel → "YYYY-MM-DD" (or "" when empty, or the text itself when it is not a date). */
export function dayText(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return s;
}

/** "1,500.50" or "1500.5" → 1500.5; null when it is not a plain number. */
export function numberText(raw: string): number | null {
  const s = raw.trim().replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** A date and time typed or formatted in Excel → "YYYY-MM-DDTHH:mm" ("" when empty; the text itself when unreadable). */
export function dateTimeText(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (m) return `${m[1]}T${m[2] ?? "09"}:${m[3] ?? "00"}`;
  const d = dayText(s);
  const dmy = /^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(d);
  if (dmy) return `${dmy[1]}T${(dmy[2] ?? "09").padStart(2, "0")}:${dmy[3] ?? "00"}`;
  return s;
}

export type TableColumns<K extends string> = Record<K, { header: string; aliases?: string[]; required?: boolean }>;
export type TableRow<K extends string> = { row: number } & Record<K, string>;

export async function readUpload(file: File): Promise<ArrayBuffer> {
  if (file.size > EXCEL_MAX_BYTES) {
    const message = "The file is too large (5 MB at most).";
    throw new BadRequestError(message, { file: [message] });
  }
  return file.arrayBuffer();
}

/**
 * Reads the first sheet (or the sheet named `sheetName`) of an Excel file. The header row may list the columns in any
 * order and with other capital letters or spacing, and a title may stand above it (first 10 rows); columns that are not in `columns` are ignored (so an exported file
 * can be uploaded again).
 */
export async function readTable<K extends string>(
  buffer: ArrayBuffer,
  sheetName: string,
  columns: TableColumns<K>,
  emptyMessage: string,
  maxRows = EXCEL_MAX_ROWS,
): Promise<TableRow<K>[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new BadRequestError("Could not read this file. Upload an Excel file (.xlsx).", {
      file: ["Upload an Excel file (.xlsx)."],
    });
  }
  const ws = wb.getWorksheet(sheetName) ?? wb.worksheets[0];
  if (!ws) throw new BadRequestError("The file has no sheet.", { file: ["The file has no sheet."] });

  const keys = Object.keys(columns) as K[];
  const headerAt = (n: number) => {
    const found: Partial<Record<K, number>> = {};
    ws.getRow(n).eachCell((cell, col) => {
      const name = squash(cellText(cell.value));
      for (const key of keys) {
        const names = [columns[key].header, ...(columns[key].aliases ?? [])].map(squash);
        if (found[key] === undefined && names.includes(name)) found[key] = col;
      }
    });
    return found;
  };
  const complete = (found: Partial<Record<K, number>>) => keys.every((k) => !columns[k].required || found[k] !== undefined);
  let header = 1;
  while (header < Math.min(10, ws.rowCount) && !complete(headerAt(header))) header++;
  if (!complete(headerAt(header))) header = 1;
  const at = headerAt(header);
  if (!complete(at)) {
    const message = `The first row must have the columns: ${keys
      .filter((k) => columns[k].required)
      .map((k) => columns[k].header)
      .join(", ")}.`;
    throw new BadRequestError(message, { file: [message] });
  }

  const rows: TableRow<K>[] = [];
  for (let n = header + 1; n <= ws.rowCount; n++) {
    const r = ws.getRow(n);
    const row = { row: n } as TableRow<K>;
    let any = false;
    for (const key of keys) {
      const col = at[key];
      const text = col === undefined ? "" : cellText(r.getCell(col).value);
      (row as Record<string, string | number>)[key] = text;
      if (text) any = true;
    }
    // A completely empty row is skipped (people leave blank lines at the end).
    if (!any) continue;
    rows.push(row);
    if (rows.length > maxRows) {
      const message = `A file can have at most ${maxRows} rows. Split it into smaller files.`;
      throw new BadRequestError(message, { file: [message] });
    }
  }
  if (rows.length === 0) throw new BadRequestError(emptyMessage, { file: [emptyMessage] });
  return rows;
}

export type SheetSpec = {
  name: string;
  headers: string[];
  widths?: number[];
  rows: (string | number | null)[][];
  /** Columns (1-based) kept as Text so Excel does not strip a leading zero or turn a long number into 3.5E+14. */
  textColumns?: number[];
};

function addSheet(wb: ExcelJS.Workbook, sheet: SheetSpec) {
  const ws = wb.addWorksheet(sheet.name);
  ws.addRow(sheet.headers);
  for (const col of sheet.textColumns ?? []) ws.getColumn(col).numFmt = "@";
  for (const r of sheet.rows) ws.addRow(r);
  const head = ws.getRow(1);
  head.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  ws.columns = sheet.headers.map((h, i) => ({ width: sheet.widths?.[i] ?? Math.max(14, h.length + 4) }));
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

/** A styled workbook: bold coloured header, frozen first row, one optional instruction sheet. */
export async function buildWorkbook(sheet: SheetSpec, instructions?: string[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  addSheet(wb, sheet);
  if (instructions?.length) {
    const help = wb.addWorksheet("Instructions");
    instructions.forEach((t, i) => {
      help.getCell(`A${i + 1}`).value = t;
      help.getCell(`A${i + 1}`).font = { name: "Arial", bold: i === 0 };
    });
    help.getColumn(1).width = 120;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The same with several sheets, one per list. */
export async function buildBook(sheets: SheetSpec[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) addSheet(wb, s);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The download answer for an Excel file. */
export function xlsxResponse(body: Buffer, filename: string): Response {
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** `2026-12-10` for file names. */
export const todayStamp = () => new Date().toISOString().slice(0, 10);

/** Most rows one export writes (a larger result asks to narrow the filters). */
export const EXPORT_MAX_ROWS = 20000;
