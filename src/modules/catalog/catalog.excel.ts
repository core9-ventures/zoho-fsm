import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { catalogListWhere } from "./catalog.service";
import {
  ITEM_TYPE_LABEL,
  LOW_STOCK_THRESHOLD,
  serviceItemSchema,
  type ItemType,
  type ServiceItemListQuery,
} from "./catalog.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS, numberText, readTable, readUpload, type TableColumns, type TableRow } from "@/lib/excel";
import type { ImportChange, ImportChoice, ImportOutcome, ImportReport, ImportRowIssue } from "@/lib/excel-import";
import { nullIfEmpty } from "@/lib/validation";
import { dateRangeWhere } from "@/lib/date-range";

type Key = "name" | "type" | "sku" | "unitPrice" | "taxPercent" | "stockQty" | "active";

/** One row = one service or part of the price list. */
const COLS: TableColumns<Key> = {
  name: { header: "Name", aliases: ["Item", "Item Name"], required: true },
  type: { header: "Type", required: true },
  sku: { header: "SKU", aliases: ["Code", "SKU / code"] },
  unitPrice: { header: "Unit Price", aliases: ["Price"] },
  taxPercent: { header: "Tax %", aliases: ["Tax", "Tax Percent"] },
  stockQty: { header: "Stock Qty", aliases: ["Stock", "Quantity", "Qty"] },
  active: { header: "Active" },
};
const KEYS = Object.keys(COLS) as Key[];
const HEADERS = KEYS.map((k) => COLS[k].header);
const SHEET = "Catalog";
const lower = (s: string) => s.trim().toLowerCase();
const money = (n: number) => n.toFixed(2);

const TYPE_OF: Record<string, ItemType> = { service: "SERVICE", part: "PART" };
const YES = new Set(["yes", "y", "true", "1", "active"]);
const NO = new Set(["no", "n", "false", "0", "inactive"]);

type Values = {
  name: string;
  type: ItemType;
  sku: string;
  unitPrice: number | null;
  taxPercent: number | null;
  /** null = the cell was empty (a new part then has no stock tracking; an existing one keeps its quantity). */
  stockQty: number | null;
  isActive: boolean | null;
};

async function analyze(db: AppDb, rows: TableRow<Key>[]) {
  const invalid: ImportRowIssue[] = [];
  const items = await db.serviceItem.findMany({
    select: { id: true, name: true, type: true, sku: true, unitPrice: true, taxPercent: true, stockQty: true, isActive: true },
  });
  const bySku = new Map(items.filter((i) => i.sku).map((i) => [lower(i.sku!), i]));
  const byName = new Map(items.map((i) => [`${i.type}|${lower(i.name)}`, i]));

  const fresh: Values[] = [];
  const choices: ImportChoice[] = [];
  const updates = new Map<string, { id: string; data: Prisma.ServiceItemUncheckedUpdateInput }>();
  let unchanged = 0;
  const seen = new Set<string>();

  for (const r of rows) {
    const bad = (reason: string) => invalid.push({ row: r.row, label: r.name || r.sku, reason });
    const type = TYPE_OF[lower(r.type)];
    if (!type) {
      bad("Type must be Service or Part.");
      continue;
    }
    const price = r.unitPrice.trim() === "" ? null : numberText(r.unitPrice);
    if (r.unitPrice.trim() !== "" && price === null) {
      bad("Unit Price must be a number.");
      continue;
    }
    const tax = r.taxPercent.trim() === "" ? null : numberText(r.taxPercent.replace("%", ""));
    if (r.taxPercent.trim() !== "" && tax === null) {
      bad("Tax % must be a number.");
      continue;
    }
    const stock = r.stockQty.trim() === "" ? null : numberText(r.stockQty);
    if (r.stockQty.trim() !== "" && stock === null) {
      bad("Stock Qty must be a number.");
      continue;
    }
    const act = lower(r.active);
    if (act && !YES.has(act) && !NO.has(act)) {
      bad("Active must be Yes or No.");
      continue;
    }
    const parsed = serviceItemSchema.safeParse({
      name: r.name,
      type,
      sku: r.sku,
      unitPrice: price ?? 0,
      taxPercent: tax ?? 0,
      stockQty: type === "PART" ? stock : null,
    });
    if (!parsed.success) {
      bad(parsed.error.issues[0].message);
      continue;
    }
    const v = parsed.data;
    const identity = v.sku ? `s|${lower(v.sku)}` : `n|${type}|${lower(v.name)}`;
    if (seen.has(identity)) {
      bad(v.sku ? `SKU ${v.sku} is listed twice.` : `${v.name} is listed twice.`);
      continue;
    }
    seen.add(identity);
    const value: Values = {
      name: v.name,
      type,
      sku: v.sku,
      unitPrice: price,
      taxPercent: tax,
      stockQty: type === "PART" ? stock : null,
      isActive: act ? YES.has(act) : null,
    };

    const have = (v.sku ? bySku.get(lower(v.sku)) : undefined) ?? byName.get(`${type}|${lower(v.name)}`);
    if (!have) {
      fresh.push(value);
      continue;
    }

    // An existing item: a blank cell never erases what is stored; only filled cells that differ are offered.
    const changes: ImportChange[] = [];
    const data: Prisma.ServiceItemUncheckedUpdateInput = {};
    if (value.name !== have.name) {
      changes.push({ field: "Name", old: have.name, new: value.name });
      data.name = value.name;
    }
    if (type !== have.type) {
      changes.push({ field: "Type", old: ITEM_TYPE_LABEL[have.type as ItemType], new: ITEM_TYPE_LABEL[type] });
      data.type = type;
      if (type === "SERVICE") data.stockQty = null;
    }
    if (value.sku && lower(value.sku) !== lower(have.sku ?? "")) {
      changes.push({ field: "SKU", old: have.sku ?? "", new: value.sku });
      data.sku = value.sku;
    }
    if (price !== null && price !== Number(have.unitPrice)) {
      changes.push({ field: "Unit price", old: money(Number(have.unitPrice)), new: money(price) });
      data.unitPrice = new Prisma.Decimal(money(price));
    }
    if (tax !== null && tax !== Number(have.taxPercent)) {
      changes.push({ field: "Tax %", old: money(Number(have.taxPercent)), new: money(tax) });
      data.taxPercent = new Prisma.Decimal(money(tax));
    }
    if (type === "PART" && value.stockQty !== null) {
      const old = have.stockQty == null ? null : Number(have.stockQty);
      if (old === null || value.stockQty !== old) {
        changes.push({ field: "Stock qty", old: old === null ? "not tracked" : money(old), new: money(value.stockQty) });
        data.stockQty = new Prisma.Decimal(money(value.stockQty));
      }
    }
    if (value.isActive !== null && value.isActive !== have.isActive) {
      changes.push({ field: "Active", old: have.isActive ? "Yes" : "No", new: value.isActive ? "Yes" : "No" });
      data.isActive = value.isActive;
    }
    if (changes.length === 0) {
      unchanged++;
      continue;
    }
    const key = `i|${have.id}`;
    choices.push({ key, row: r.row, label: have.name, what: ITEM_TYPE_LABEL[have.type as ItemType], changes });
    updates.set(key, { id: have.id, data });
  }

  const report: ImportReport = {
    total: rows.length,
    added: [{ label: "new items", count: fresh.length }],
    unchangedCount: unchanged,
    choices,
    invalid,
  };
  return { report, fresh, updates };
}

async function load(file: File) {
  return readTable(await readUpload(file), SHEET, COLS, "The file has no items. Fill the rows under the header.");
}

export const catalogExcel = {
  async preview(db: AppDb, file: File): Promise<ImportReport> {
    return (await analyze(db, await load(file))).report;
  },

  /** Saves new items. `update` lists the keys of the choices whose stored values the file's values replace. */
  async import(db: AppDb, actor: CurrentUser, file: File, update: string[]): Promise<ImportOutcome> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    const companyId = actor.companyId;
    const { report, fresh, updates } = await analyze(db, await load(file));
    const chosen = update.filter((k) => updates.has(k));
    await db.$withTx(async () => {
      for (let i = 0; i < fresh.length; i += 1000) {
        await db.serviceItem.createMany({
          data: fresh.slice(i, i + 1000).map((v) => ({
            id: randomUUID(),
            companyId,
            name: v.name,
            type: v.type,
            sku: nullIfEmpty(v.sku),
            unitPrice: new Prisma.Decimal(money(v.unitPrice ?? 0)),
            taxPercent: new Prisma.Decimal(money(v.taxPercent ?? 0)),
            stockQty: v.type === "PART" && v.stockQty !== null ? new Prisma.Decimal(money(v.stockQty)) : null,
            isActive: v.isActive ?? true,
          })),
        });
      }
      for (const k of chosen) {
        const u = updates.get(k)!;
        await db.serviceItem.update({ where: { id: u.id }, data: u.data });
      }
    });
    const parts: string[] = [];
    if (fresh.length) parts.push(`${fresh.length} new items`);
    if (chosen.length) parts.push(`${chosen.length} updated`);
    const kept = report.choices.length - chosen.length;
    if (kept > 0) parts.push(`${kept} kept as before`);
    if (report.invalid.length) parts.push(`${report.invalid.length} rows skipped`);
    return { message: parts.length ? parts.join(", ") : "Nothing to save", invalid: report.invalid };
  },

  async sample(): Promise<Buffer> {
    const row = (v: Partial<Record<Key, string>>) => KEYS.map((k) => v[k] ?? "");
    return buildWorkbook(
      {
        name: SHEET,
        headers: HEADERS,
        widths: [36, 12, 16, 14, 10, 12, 10],
        textColumns: [3],
        rows: [
          row({ name: "GPS tracker installation", type: "Service", sku: "SRV-INST-GPS", unitPrice: "3500", taxPercent: "16", active: "Yes" }),
          row({ name: "Dashcam installation", type: "Service", sku: "SRV-INST-CAM", unitPrice: "4500", taxPercent: "16", active: "Yes" }),
          row({ name: "Visit and fault check", type: "Service", unitPrice: "1500", taxPercent: "16", active: "Yes" }),
          row({ name: "GPS tracker FMB920", type: "Part", sku: "PRT-GPS-920", unitPrice: "18500", taxPercent: "16", stockQty: "40", active: "Yes" }),
          row({ name: "SIM card (data)", type: "Part", sku: "PRT-SIM", unitPrice: "300", taxPercent: "16", stockQty: "120", active: "Yes" }),
          row({ name: "Fuel sensor cable 2 m", type: "Part", sku: "PRT-FUEL-CBL", unitPrice: "850", taxPercent: "16", stockQty: "6", active: "No" }),
        ],
      },
      [
        "How to fill the Catalog sheet",
        "One row per service or part of your price list.",
        "Name and Type are required. Type is Service or Part.",
        "SKU: optional, unique. An item with the same SKU is matched, not duplicated; without a SKU the Type and Name are matched.",
        "Unit Price and Tax %: numbers, at most 2 decimals (for example 3500 and 16). Empty means 0 for a new item.",
        `Stock Qty: for parts only. It is the quantity in stock after the import and it replaces the stored quantity. Empty means the stock is not tracked for a new part, and an existing part keeps its quantity. Parts at ${LOW_STOCK_THRESHOLD} or fewer are shown as Low stock.`,
        "Active: Yes or No. Empty means Yes for a new item.",
        "A cell left empty never erases what is already stored. If a filled cell differs from what is stored, you are asked to keep the old value or use the new one.",
        "At most 5,000 rows and 5 MB per file. The columns can be in any order. The rows in the Catalog sheet are dummy examples, not real items.",
      ],
    );
  },

  async export(db: AppDb, q: Pick<ServiceItemListQuery, "type" | "status" | "stock" | "search" | "from" | "to">): Promise<Buffer> {
    const items = await db.serviceItem.findMany({
      where: { AND: [catalogListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: [{ type: "asc" }, { name: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    if (items.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} items match. Narrow the search and export again.`);
    }
    return buildWorkbook({
      name: SHEET,
      headers: [...HEADERS, "Low Stock"],
      widths: [36, 12, 16, 14, 10, 12, 10, 12],
      textColumns: [3],
      rows: items.map((i) => {
        const stock = i.stockQty == null ? null : Number(i.stockQty);
        return [
          i.name,
          ITEM_TYPE_LABEL[i.type as ItemType],
          i.sku ?? "",
          Number(i.unitPrice),
          Number(i.taxPercent),
          stock,
          i.isActive ? "Yes" : "No",
          i.type === "PART" && stock != null && stock <= LOW_STOCK_THRESHOLD ? "Yes" : "",
        ];
      }),
    });
  },
};
