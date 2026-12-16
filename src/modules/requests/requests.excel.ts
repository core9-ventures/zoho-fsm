import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { requestListWhere } from "./requests.service";
import {
  CATEGORY_LABEL,
  REQUEST_CATEGORIES,
  REQUEST_SOURCES,
  REQUEST_STATUS_LABEL,
  SOURCE_LABEL,
  requestSchema,
  type RequestListQuery,
  type RequestSource,
} from "./requests.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError } from "@/lib/errors";
import {
  buildWorkbook,
  dateTimeText,
  EXPORT_MAX_ROWS,
  readTable,
  readUpload,
  type TableColumns,
  type TableRow,
} from "@/lib/excel";
import type { ImportChange, ImportChoice, ImportOutcome, ImportReport, ImportRowIssue } from "@/lib/excel-import";
import { formatNumber } from "@/lib/numbers";
import { formatIn, fromCompanyTime } from "@/lib/tz";
import { nullIfEmpty } from "@/lib/validation";
import { dateRangeWhere } from "@/lib/date-range";

type Key =
  | "zohoTicket"
  | "customer"
  | "site"
  | "asset"
  | "title"
  | "description"
  | "priority"
  | "source"
  | "category"
  | "contactName"
  | "contactPhone"
  | "contactEmail"
  | "preferredAt";

/** One row = one service request (a ticket). */
const COLS: TableColumns<Key> = {
  zohoTicket: { header: "Zoho Ticket", aliases: ["Ticket", "Ticket No", "Ticket Number"] },
  customer: { header: "Customer Name", aliases: ["Customer"], required: true },
  site: { header: "Site", aliases: ["Site Address", "Address"] },
  asset: { header: "Asset", aliases: ["Asset Name", "Vehicle"] },
  title: { header: "Title", aliases: ["Subject"], required: true },
  description: { header: "Description" },
  priority: { header: "Priority" },
  source: { header: "Source" },
  category: { header: "Category" },
  contactName: { header: "Contact Name" },
  contactPhone: { header: "Contact Phone" },
  contactEmail: { header: "Contact Email" },
  preferredAt: { header: "Preferred Visit", aliases: ["Preferred Time", "Preferred Date"] },
};
const KEYS = Object.keys(COLS) as Key[];
const HEADERS = KEYS.map((k) => COLS[k].header);
const SHEET = "Requests";
const lower = (s: string) => s.trim().toLowerCase();
const squash = (s: string) => lower(s).replace(/[^a-z]/g, "");

const PRIORITY_OF: Record<string, "HIGH" | "MEDIUM" | "LOW"> = { high: "HIGH", medium: "MEDIUM", low: "LOW" };
const PRIORITY_LABEL = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" } as const;
const SOURCE_OF: Record<string, RequestSource> = Object.fromEntries(
  REQUEST_SOURCES.flatMap((s) => [
    [squash(s), s],
    [squash(SOURCE_LABEL[s]), s],
  ]),
);
const CATEGORY_OF: Record<string, (typeof REQUEST_CATEGORIES)[number]> = Object.fromEntries(
  REQUEST_CATEGORIES.flatMap((c) => [
    [squash(c), c],
    [squash(CATEGORY_LABEL[c]), c],
    [squash(CATEGORY_LABEL[c].split(" / ")[0]), c],
  ]),
);

const OPEN = ["NEW", "ESTIMATED"];

type Input = ReturnType<typeof requestSchema.parse>;

async function analyze(db: AppDb, companyId: string, rows: TableRow<Key>[]) {
  const invalid: ImportRowIssue[] = [];
  const company = await db.company.findFirst({ where: { id: companyId }, select: { timeZone: true } });
  const tz = company?.timeZone ?? "UTC";

  const customers = await db.customer.findMany({ select: { id: true, name: true } });
  const customerOf = new Map(customers.map((c) => [lower(c.name), c]));
  const used = [...new Set(rows.map((r) => customerOf.get(lower(r.customer))?.id).filter((x): x is string => !!x))];
  const sites = used.length
    ? await db.serviceAddress.findMany({
        where: { customerId: { in: used } },
        select: { id: true, customerId: true, label: true, addressLine: true },
      })
    : [];
  const assets = used.length
    ? await db.asset.findMany({ where: { customerId: { in: used } }, select: { id: true, customerId: true, name: true, imei: true } })
    : [];
  const requests = await db.serviceRequest.findMany({
    where: { zohoTicket: { not: null } },
    select: {
      id: true,
      number: true,
      customerId: true,
      addressId: true,
      assetId: true,
      title: true,
      description: true,
      priority: true,
      source: true,
      category: true,
      zohoTicket: true,
      contactName: true,
      contactPhone: true,
      contactEmail: true,
      preferredAt: true,
      status: true,
    },
  });
  const byTicket = new Map(requests.map((r) => [lower(r.zohoTicket!), r]));

  const fresh: Input[] = [];
  const choices: ImportChoice[] = [];
  const updates = new Map<string, { id: string; data: Prisma.ServiceRequestUncheckedUpdateInput }>();
  let unchanged = 0;
  const seenTicket = new Set<string>();

  for (const r of rows) {
    const bad = (reason: string) => invalid.push({ row: r.row, label: r.title || r.zohoTicket || r.customer, reason });
    const customer = customerOf.get(lower(r.customer));
    if (!r.customer.trim()) {
      bad("Customer Name is required.");
      continue;
    }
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
        bad(`Site "${r.site}" was not found for ${customer.name}.`);
        continue;
      }
      addressId = s.id;
    }
    let assetId = "";
    if (r.asset.trim()) {
      const a = assets.find(
        (x) => x.customerId === customer.id && (lower(x.name) === lower(r.asset) || lower(x.imei ?? "") === lower(r.asset)),
      );
      if (!a) {
        bad(`Asset "${r.asset}" was not found for ${customer.name}.`);
        continue;
      }
      assetId = a.id;
    }
    const priorityText = squash(r.priority);
    const priority = priorityText ? PRIORITY_OF[priorityText] : undefined;
    if (priorityText && !priority) {
      bad("Priority must be High, Medium or Low.");
      continue;
    }
    const sourceText = squash(r.source);
    const source = sourceText ? SOURCE_OF[sourceText] : undefined;
    if (sourceText && !source) {
      bad(`Source must be one of: ${REQUEST_SOURCES.map((s) => SOURCE_LABEL[s]).join(", ")}.`);
      continue;
    }
    const categoryText = squash(r.category);
    const category = categoryText ? CATEGORY_OF[categoryText] : undefined;
    if (categoryText && !category) {
      bad(`Category must be one of: ${REQUEST_CATEGORIES.map((c) => CATEGORY_LABEL[c]).join(", ")}.`);
      continue;
    }
    const parsed = requestSchema.safeParse({
      customerId: customer.id,
      addressId,
      assetId,
      title: r.title,
      description: r.description,
      zohoTicket: r.zohoTicket,
      priority: priority ?? "MEDIUM",
      source: source ?? "PHONE",
      category: category ?? "",
      contactName: r.contactName,
      contactPhone: r.contactPhone,
      contactEmail: r.contactEmail,
      preferredAt: dateTimeText(r.preferredAt),
    });
    if (!parsed.success) {
      bad(parsed.error.issues[0].message);
      continue;
    }
    const v = parsed.data;
    const ticket = lower(v.zohoTicket ?? "");
    if (ticket) {
      if (seenTicket.has(ticket)) {
        bad(`Zoho ticket ${v.zohoTicket} is listed twice.`);
        continue;
      }
      seenTicket.add(ticket);
    }
    const have = ticket ? byTicket.get(ticket) : undefined;
    // Without a ticket number a row cannot be matched, so it is always a new request.
    if (!have) {
      fresh.push(v);
      continue;
    }
    if (have.customerId !== customer.id) {
      bad(`Zoho ticket ${v.zohoTicket} already belongs to ${have.number} of another customer.`);
      continue;
    }
    if (!OPEN.includes(have.status)) {
      // A converted or cancelled request is closed: it is never changed by an import.
      unchanged++;
      continue;
    }

    const changes: ImportChange[] = [];
    const data: Prisma.ServiceRequestUncheckedUpdateInput = {};
    const text = (field: string, incoming: string, stored: string | null, col: string) => {
      if (incoming && incoming !== (stored ?? "")) {
        changes.push({ field, old: stored ?? "", new: incoming });
        data[col as "title"] = incoming;
      }
    };
    text("Title", v.title, have.title, "title");
    text("Description", v.description, have.description, "description");
    text("Contact name", v.contactName, have.contactName, "contactName");
    text("Contact phone", v.contactPhone, have.contactPhone, "contactPhone");
    text("Contact email", v.contactEmail, have.contactEmail, "contactEmail");
    if (priority && priority !== have.priority) {
      changes.push({ field: "Priority", old: PRIORITY_LABEL[have.priority], new: PRIORITY_LABEL[priority] });
      data.priority = priority;
    }
    if (source && source !== have.source) {
      changes.push({ field: "Source", old: SOURCE_LABEL[have.source as RequestSource] ?? have.source, new: SOURCE_LABEL[source] });
      data.source = source;
    }
    if (category && category !== (have.category ?? "")) {
      changes.push({ field: "Category", old: CATEGORY_LABEL[have.category as keyof typeof CATEGORY_LABEL] ?? "", new: CATEGORY_LABEL[category] });
      data.category = category;
    }
    if (addressId && addressId !== have.addressId) {
      changes.push({ field: "Site", old: sites.find((x) => x.id === have.addressId)?.addressLine ?? "", new: r.site.trim() });
      data.addressId = addressId;
    }
    if (assetId && assetId !== have.assetId) {
      changes.push({ field: "Asset", old: assets.find((x) => x.id === have.assetId)?.name ?? "", new: r.asset.trim() });
      data.assetId = assetId;
    }
    if (v.preferredAt) {
      const when = fromCompanyTime(v.preferredAt, tz);
      if (!have.preferredAt || when.getTime() !== have.preferredAt.getTime()) {
        changes.push({
          field: "Preferred visit",
          old: have.preferredAt ? formatIn(have.preferredAt, tz, "yyyy-MM-dd HH:mm") : "",
          new: v.preferredAt.replace("T", " "),
        });
        data.preferredAt = when;
      }
    }
    if (changes.length === 0) {
      unchanged++;
      continue;
    }
    const key = `r|${have.id}`;
    choices.push({ key, row: r.row, label: `${have.number} · ${have.title}`, what: "Request", changes });
    updates.set(key, { id: have.id, data });
  }

  const report: ImportReport = {
    total: rows.length,
    added: [{ label: "new requests", count: fresh.length }],
    unchangedCount: unchanged,
    choices,
    invalid,
  };
  return { report, fresh, updates, tz };
}

async function load(file: File) {
  return readTable(await readUpload(file), SHEET, COLS, "The file has no requests. Fill the rows under the header.");
}

export const requestsExcel = {
  async preview(db: AppDb, actor: CurrentUser, file: File): Promise<ImportReport> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    return (await analyze(db, actor.companyId, await load(file))).report;
  },

  /**
   * Saves new requests with their SR-numbers, in order of the rows. A row with the Zoho ticket of an open request is
   * a choice: `update` lists the keys whose stored values the file's values replace.
   */
  async import(db: AppDb, actor: CurrentUser, file: File, update: string[]): Promise<ImportOutcome> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    const companyId = actor.companyId;
    const { report, fresh, updates, tz } = await analyze(db, companyId, await load(file));
    const chosen = update.filter((k) => updates.has(k));
    await db.$withTx(async () => {
      if (fresh.length > 0) {
        // One statement reserves the whole block of numbers.
        const rows = await db.$rawInContext(
          (tx) =>
            tx.$queryRaw<{ last: number }[]>`
            INSERT INTO "NumberSequence" ("companyId", "entityType", "last")
            VALUES (${companyId}, 'SR', ${fresh.length})
            ON CONFLICT ("companyId", "entityType")
            DO UPDATE SET "last" = "NumberSequence"."last" + ${fresh.length}
            RETURNING "last"`,
        );
        const first = rows[0].last - fresh.length + 1;
        for (let i = 0; i < fresh.length; i += 1000) {
          await db.serviceRequest.createMany({
            data: fresh.slice(i, i + 1000).map((v, j) => ({
              id: randomUUID(),
              companyId,
              number: formatNumber("SR", first + i + j),
              customerId: v.customerId,
              addressId: v.addressId || null,
              assetId: v.assetId || null,
              title: v.title,
              description: nullIfEmpty(v.description),
              priority: v.priority,
              source: v.source,
              category: v.category || null,
              zohoTicket: nullIfEmpty(v.zohoTicket ?? ""),
              contactName: nullIfEmpty(v.contactName),
              contactPhone: nullIfEmpty(v.contactPhone),
              contactEmail: nullIfEmpty(v.contactEmail),
              preferredAt: v.preferredAt ? fromCompanyTime(v.preferredAt, tz) : null,
            })),
          });
        }
      }
      for (const k of chosen) {
        const u = updates.get(k)!;
        await db.serviceRequest.update({ where: { id: u.id }, data: u.data });
      }
    });
    const parts: string[] = [];
    if (fresh.length) parts.push(`${fresh.length} new requests`);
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
        widths: [16, 26, 30, 28, 34, 40, 10, 12, 16, 18, 16, 26, 18],
        textColumns: [1, 11],
        rows: [
          row({
            zohoTicket: "ZD-10231",
            customer: "Magnum Logistics",
            site: "Plot 14, Industrial Estate",
            asset: "Toyota Hilux — LEA-1234",
            title: "GPS tracker offline since yesterday",
            description: "Vehicle shows no location updates since 9 December.",
            priority: "High",
            source: "Phone",
            category: "Repair / fault",
            contactName: "Imran (fleet manager)",
            contactPhone: "03001234567",
            contactEmail: "fleet@magnum.example",
            preferredAt: "2026-12-12 10:00",
          }),
          row({
            zohoTicket: "ZD-10232",
            customer: "Drift Vans",
            title: "MDVR rebooting while driving",
            priority: "Medium",
            source: "Email",
            category: "Repair",
            contactName: "Ops desk",
            contactEmail: "ops@driftvans.example",
          }),
          row({
            customer: "Ali Raza",
            title: "Install dashcam on a new car",
            priority: "Low",
            source: "Walk-in",
            category: "Installation",
            preferredAt: "2026-12-15",
          }),
        ],
      },
      [
        "How to fill the Requests sheet",
        "One row per service request (ticket).",
        "Customer Name and Title are required. The customer must already exist (import the customers first).",
        "Site and Asset: optional. Type the site's address or label, and the asset's name or IMEI, exactly as they are in Customers and Assets. They must belong to this customer.",
        "Zoho Ticket: optional. A row whose ticket number matches an open request is not added again: you are asked whether to keep the old values or use the new ones. A row without a ticket number is always added as a new request. Closed (converted or cancelled) requests are never changed.",
        "Priority: High, Medium or Low (empty means Medium). Source: Phone, Email, Web, WhatsApp or Walk-in (empty means Phone).",
        `Category: ${REQUEST_CATEGORIES.map((c) => CATEGORY_LABEL[c]).join(", ")}. Optional.`,
        "Preferred Visit: a date and time like 2026-12-12 10:00 (a date alone means 09:00), in your company's time zone.",
        "New requests get the next SR numbers in the order of the rows. All imported requests start as New.",
        "A cell left empty never erases what is already stored.",
        "At most 5,000 rows and 5 MB per file. The columns can be in any order. The rows in the Requests sheet are dummy examples, not real requests.",
      ],
    );
  },

  async export(db: AppDb, actor: CurrentUser, q: Pick<RequestListQuery, "status" | "source" | "priority" | "search" | "from" | "to">) {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    const tz = (await db.company.findFirst({ where: { id: actor.companyId }, select: { timeZone: true } }))?.timeZone ?? "UTC";
    const rows = await db.serviceRequest.findMany({
      where: { AND: [requestListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: [{ createdAt: "desc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        number: true,
        zohoTicket: true,
        title: true,
        description: true,
        priority: true,
        source: true,
        category: true,
        contactName: true,
        contactPhone: true,
        contactEmail: true,
        preferredAt: true,
        status: true,
        createdAt: true,
        customer: { select: { name: true } },
        address: { select: { addressLine: true, deletedAt: true } },
        asset: { select: { name: true, deletedAt: true } },
      },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} requests match. Narrow the filters and export again.`);
    }
    return buildWorkbook({
      name: SHEET,
      headers: [...HEADERS, "Request No", "Status", "Created At"],
      widths: [16, 26, 30, 28, 34, 40, 10, 12, 16, 18, 16, 26, 18, 14, 12, 18],
      textColumns: [1, 11],
      rows: rows.map((r) => [
        r.zohoTicket ?? "",
        r.customer.name,
        r.address && !r.address.deletedAt ? r.address.addressLine : "",
        r.asset && !r.asset.deletedAt ? r.asset.name : "",
        r.title,
        r.description ?? "",
        PRIORITY_LABEL[r.priority],
        SOURCE_LABEL[r.source as RequestSource] ?? r.source,
        CATEGORY_LABEL[r.category as keyof typeof CATEGORY_LABEL] ?? "",
        r.contactName ?? "",
        r.contactPhone ?? "",
        r.contactEmail ?? "",
        r.preferredAt ? formatIn(r.preferredAt, tz, "yyyy-MM-dd HH:mm") : "",
        r.number,
        REQUEST_STATUS_LABEL[r.status],
        formatIn(r.createdAt, tz, "yyyy-MM-dd HH:mm"),
      ]),
    });
  },
};
