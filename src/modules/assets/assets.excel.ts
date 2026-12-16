import "server-only";
import { randomUUID } from "node:crypto";
import { assetListWhere, warrantyState } from "./assets.service";
import {
  ASSET_STATUS_LABEL,
  ASSET_STATUSES,
  WARRANTY_LABEL,
  assetSchema,
  type AssetListQuery,
  type AssetStatus,
} from "./assets.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError } from "@/lib/errors";
import {
  buildWorkbook,
  dayText,
  EXPORT_MAX_ROWS,
  readTable,
  readUpload,
  type TableColumns,
  type TableRow,
} from "@/lib/excel";
import type { ImportChange, ImportChoice, ImportOutcome, ImportReport, ImportRowIssue } from "@/lib/excel-import";
import { todayIn } from "@/lib/tz";
import { dateOnly, dateOrNull, nullIfEmpty } from "@/lib/validation";
import { dateRangeWhere } from "@/lib/date-range";

type Key =
  | "customer"
  | "site"
  | "name"
  | "category"
  | "brand"
  | "model"
  | "imei"
  | "installDate"
  | "warrantyEndDate"
  | "status";

/** One row = one asset: a customer's vehicle with the tracking device fitted on it. */
const COLS: TableColumns<Key> = {
  customer: { header: "Customer Name", aliases: ["Customer"], required: true },
  site: { header: "Site", aliases: ["Site Address", "Address"] },
  name: { header: "Vehicle No", aliases: ["Asset Name", "Name", "Vehicle", "Vehicle Number"], required: true },
  category: { header: "Category" },
  brand: { header: "Brand" },
  model: { header: "Model" },
  imei: { header: "IMEI", aliases: ["IMEI Number", "IMEI No", "Serial Number", "Serial", "Serial No"] },
  installDate: { header: "Install Date" },
  warrantyEndDate: { header: "Warranty Ends", aliases: ["Warranty End Date", "Warranty End"] },
  status: { header: "Status" },
};
const KEYS = Object.keys(COLS) as Key[];
const HEADERS = KEYS.map((k) => COLS[k].header);
const SHEET = "Assets";
const lower = (s: string) => s.trim().toLowerCase();
const squash = (s: string) => lower(s).replace(/[^a-z]/g, "");

const STATUS_OF: Record<string, AssetStatus> = {
  active: "ACTIVE",
  inrepair: "IN_REPAIR",
  retired: "RETIRED",
};

type Values = {
  customerId: string;
  addressId: string;
  name: string;
  category: string;
  brand: string;
  model: string;
  imei: string;
  installDate: string;
  warrantyEndDate: string;
  status: AssetStatus | undefined;
};

const FIELDS = [
  ["name", "Vehicle no"],
  ["category", "Category"],
  ["brand", "Brand"],
  ["model", "Model"],
  ["imei", "IMEI"],
  ["installDate", "Install date"],
  ["warrantyEndDate", "Warranty ends"],
] as const;

async function analyze(db: AppDb, rows: TableRow<Key>[]) {
  const invalid: ImportRowIssue[] = [];

  const customers = await db.customer.findMany({ select: { id: true, name: true } });
  const customerOf = new Map(customers.map((c) => [lower(c.name), c]));
  const used = [...new Set(rows.map((r) => customerOf.get(lower(r.customer))?.id).filter((x): x is string => !!x))];
  const sites = used.length
    ? await db.serviceAddress.findMany({
        where: { customerId: { in: used } },
        select: { id: true, customerId: true, label: true, addressLine: true },
      })
    : [];
  const assets = await db.asset.findMany({
    select: {
      id: true,
      customerId: true,
      addressId: true,
      name: true,
      category: true,
      brand: true,
      model: true,
      imei: true,
      installDate: true,
      warrantyEndDate: true,
      status: true,
    },
  });
  const byImei = new Map(assets.filter((a) => a.imei).map((a) => [lower(a.imei!), a]));
  const byName = new Map(assets.map((a) => [`${a.customerId}|${lower(a.name)}`, a]));
  const nameOfCustomer = new Map(customers.map((c) => [c.id, c.name]));

  const fresh: Values[] = [];
  const choices: ImportChoice[] = [];
  const updates = new Map<string, { id: string; data: Record<string, unknown> }>();
  let unchanged = 0;
  const seen = new Set<string>();

  for (const r of rows) {
    const bad = (reason: string) => invalid.push({ row: r.row, label: r.name || r.imei || r.customer, reason });
    if (!r.customer.trim()) {
      bad("Customer Name is required.");
      continue;
    }
    const customer = customerOf.get(lower(r.customer));
    if (!customer) {
      bad(`Customer "${r.customer}" was not found. Import the customers first.`);
      continue;
    }
    let addressId = "";
    if (r.site.trim()) {
      const s = sites.find(
        (x) => x.customerId === customer.id && (lower(x.addressLine) === lower(r.site) || lower(x.label ?? "") === lower(r.site)),
      );
      if (!s) {
        bad(`Site "${r.site}" was not found for ${customer.name}. Use the site's address as it is in Customers.`);
        continue;
      }
      addressId = s.id;
    }
    const statusText = squash(r.status);
    const status = statusText ? STATUS_OF[statusText] : undefined;
    if (statusText && !status) {
      bad(`Status must be one of: ${ASSET_STATUSES.map((s) => ASSET_STATUS_LABEL[s]).join(", ")}.`);
      continue;
    }
    const install = dayText(r.installDate);
    const warranty = dayText(r.warrantyEndDate);
    const parsed = assetSchema.safeParse({
      customerId: customer.id,
      addressId: "",
      name: r.name,
      category: r.category,
      brand: r.brand,
      model: r.model,
      imei: r.imei,
      installDate: install,
      warrantyEndDate: warranty,
      status: status ?? "ACTIVE",
    });
    if (!parsed.success) {
      bad(parsed.error.issues[0].message);
      continue;
    }
    const v = parsed.data;
    const value: Values = {
      customerId: customer.id,
      addressId,
      name: v.name,
      category: v.category,
      brand: v.brand,
      model: v.model,
      imei: v.imei,
      installDate: v.installDate,
      warrantyEndDate: v.warrantyEndDate,
      status,
    };

    const identity = v.imei ? `s|${lower(v.imei)}` : `n|${customer.id}|${lower(v.name)}`;
    if (seen.has(identity)) {
      bad(v.imei ? `IMEI ${v.imei} is listed twice.` : `${v.name} is listed twice for ${customer.name}.`);
      continue;
    }
    seen.add(identity);

    const have = (v.imei ? byImei.get(lower(v.imei)) : undefined) ?? byName.get(`${customer.id}|${lower(v.name)}`);
    if (have && have.customerId !== customer.id) {
      bad(`IMEI ${v.imei} already belongs to ${nameOfCustomer.get(have.customerId) ?? "another customer"}.`);
      continue;
    }
    if (!have) {
      fresh.push(value);
      continue;
    }

    // An existing asset: a blank cell never erases what is stored; only filled cells that differ are offered.
    const stored: Record<string, string> = {
      name: have.name,
      category: have.category ?? "",
      brand: have.brand ?? "",
      model: have.model ?? "",
      imei: have.imei ?? "",
      installDate: dateOnly(have.installDate) ?? "",
      warrantyEndDate: dateOnly(have.warrantyEndDate) ?? "",
    };
    const changes: ImportChange[] = [];
    const data: Record<string, unknown> = {};
    for (const [f, label] of FIELDS) {
      const incoming = value[f];
      if (incoming && incoming !== stored[f]) {
        changes.push({ field: label, old: stored[f], new: incoming });
        data[f] = f === "installDate" || f === "warrantyEndDate" ? dateOrNull(incoming) : incoming;
      }
    }
    if (status && status !== have.status) {
      changes.push({
        field: "Status",
        old: ASSET_STATUS_LABEL[have.status as AssetStatus] ?? have.status,
        new: ASSET_STATUS_LABEL[status],
      });
      data.status = status;
    }
    if (addressId && addressId !== have.addressId) {
      const old = sites.find((x) => x.id === have.addressId)?.addressLine ?? "";
      changes.push({ field: "Site", old, new: r.site.trim() });
      data.addressId = addressId;
    }
    if (changes.length === 0) {
      unchanged++;
      continue;
    }
    const key = `a|${have.id}`;
    choices.push({ key, row: r.row, label: `${customer.name} › ${have.name}`, what: "Asset", changes });
    updates.set(key, { id: have.id, data });
  }

  const report: ImportReport = {
    total: rows.length,
    added: [{ label: "new assets", count: fresh.length }],
    unchangedCount: unchanged,
    choices,
    invalid,
  };
  return { report, fresh, updates };
}

async function load(file: File) {
  return readTable(await readUpload(file), SHEET, COLS, "The file has no assets. Fill the rows under the header.");
}

export const assetsExcel = {
  async preview(db: AppDb, file: File): Promise<ImportReport> {
    return (await analyze(db, await load(file))).report;
  },

  async import(db: AppDb, actor: CurrentUser, file: File, update: string[]): Promise<ImportOutcome> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    const companyId = actor.companyId;
    const { report, fresh, updates } = await analyze(db, await load(file));
    const chosen = update.filter((k) => updates.has(k));
    await db.$withTx(async () => {
      for (let i = 0; i < fresh.length; i += 1000) {
        await db.asset.createMany({
          data: fresh.slice(i, i + 1000).map((a) => ({
            id: randomUUID(),
            companyId,
            customerId: a.customerId,
            addressId: a.addressId || null,
            name: a.name,
            category: nullIfEmpty(a.category),
            brand: nullIfEmpty(a.brand),
            model: nullIfEmpty(a.model),
            imei: nullIfEmpty(a.imei),
            installDate: dateOrNull(a.installDate),
            warrantyEndDate: dateOrNull(a.warrantyEndDate),
            status: a.status ?? "ACTIVE",
          })),
        });
      }
      for (const k of chosen) {
        const u = updates.get(k)!;
        await db.asset.update({ where: { id: u.id }, data: u.data });
      }
    });
    const parts: string[] = [];
    if (fresh.length) parts.push(`${fresh.length} new assets`);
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
        widths: [26, 34, 28, 16, 14, 14, 20, 14, 16, 12],
        textColumns: [7, 8, 9],
        rows: [
          row({
            customer: "Magnum Logistics",
            site: "Plot 14, Industrial Estate",
            name: "Toyota Hilux — LEA-1234",
            category: "GPS tracker",
            brand: "Magnum",
            model: "FMB920",
            imei: "356789100200037",
            installDate: "2026-11-04",
            warrantyEndDate: "2027-11-04",
            status: "Active",
          }),
          row({
            customer: "Magnum Logistics",
            site: "12 Ferozepur Road",
            name: "Hino Truck — LEB-5678",
            category: "Dashcam",
            brand: "Magnum",
            model: "MDVR-4",
            imei: "356789100200102",
            installDate: "2026-11-10",
            warrantyEndDate: "2027-11-10",
            status: "Active",
          }),
          row({
            customer: "Drift Vans",
            name: "Suzuki Bolan — KHI-9012",
            category: "GPS tracker",
            brand: "Teltonika",
            model: "FMB120",
            imei: "356789100200177",
            installDate: "2026-12-01",
            status: "In repair",
          }),
        ],
      },
      [
        "How to fill the Assets sheet",
        "One row per asset: a customer's vehicle with the tracking device fitted on it.",
        "Customer Name: required, and the customer must already exist (import the customers first). Capital letters are ignored.",
        "Site: optional. Type the site's address exactly as it is in Customers (or its label). Leave empty for no site.",
        "Vehicle No: required, the vehicle number, for example LEA-1234.",
        "IMEI: the 15-digit IMEI of the device. An asset with the same IMEI is matched, not duplicated; without an IMEI the customer and Vehicle No are matched.",
        "Install Date and Warranty Ends: dates like 2026-11-04 (day-month-year such as 04/11/2026 also works). Warranty cannot end before the install date.",
        `Status: ${ASSET_STATUSES.map((s) => ASSET_STATUS_LABEL[s]).join(", ")}. Empty means Active for a new asset.`,
        "A cell left empty never erases what is already stored. If a filled cell differs from what is stored, you are asked to keep the old value or use the new one.",
        "At most 5,000 rows and 5 MB per file. The columns can be in any order. The rows in the Assets sheet are dummy examples, not real assets.",
      ],
    );
  },

  async export(db: AppDb, q: Pick<AssetListQuery, "customerId" | "status" | "warranty" | "search" | "from" | "to">, timeZone: string) {
    const today = todayIn(timeZone);
    const rows = await db.asset.findMany({
      where: { AND: [assetListWhere(q, today), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: [{ customer: { name: "asc" } }, { name: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        name: true,
        category: true,
        brand: true,
        model: true,
        imei: true,
        installDate: true,
        warrantyEndDate: true,
        status: true,
        customer: { select: { name: true } },
        address: { select: { addressLine: true, deletedAt: true } },
        workOrders: {
          where: { deletedAt: null, status: { in: ["COMPLETED", "CLOSED"] } },
          orderBy: { completedAt: "desc" },
          take: 1,
          select: { completedAt: true },
        },
        _count: { select: { workOrders: { where: { deletedAt: null } } } },
      },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} assets match. Narrow the search and export again.`);
    }
    return buildWorkbook({
      name: SHEET,
      headers: [...HEADERS, "Warranty", "Last Service", "Work Orders"],
      widths: [26, 34, 28, 16, 14, 14, 20, 14, 16, 12, 20, 14, 12],
      textColumns: [7, 8, 9],
      rows: rows.map((a) => {
        const end = dateOnly(a.warrantyEndDate);
        return [
          a.customer.name,
          a.address && !a.address.deletedAt ? a.address.addressLine : "",
          a.name,
          a.category ?? "",
          a.brand ?? "",
          a.model ?? "",
          a.imei ?? "",
          dateOnly(a.installDate) ?? "",
          end ?? "",
          ASSET_STATUS_LABEL[a.status as AssetStatus] ?? a.status,
          WARRANTY_LABEL[warrantyState(end, today)],
          a.workOrders[0]?.completedAt ? a.workOrders[0].completedAt.toISOString().slice(0, 10) : "",
          a._count.workOrders,
        ];
      }),
    });
  },
};
