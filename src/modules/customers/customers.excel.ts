import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { customerListWhere } from "./customers.service";
import {
  CUSTOMER_TYPE_LABEL,
  addressSchema,
  updateCustomerSchema,
  type CustomerListQuery,
  type CustomerType,
} from "./customers.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS, readTable, readUpload, type TableColumns, type TableRow } from "@/lib/excel";
import type { ImportChange, ImportChoice, ImportOutcome, ImportReport, ImportRowIssue } from "@/lib/excel-import";
import { nullIfEmpty } from "@/lib/validation";
import { dateRangeWhere } from "@/lib/date-range";

type Key =
  | "name"
  | "type"
  | "email"
  | "phone"
  | "notes"
  | "project"
  | "siteLabel"
  | "address"
  | "city"
  | "state"
  | "postalCode"
  | "country"
  | "latitude"
  | "longitude";

/** One row = one site of a customer. A customer with several sites repeats its name on each row. */
const COLS: TableColumns<Key> = {
  name: { header: "Customer Name", aliases: ["Name", "Customer"], required: true },
  type: { header: "Type" },
  email: { header: "Email" },
  phone: { header: "Phone" },
  notes: { header: "Notes" },
  project: { header: "Project" },
  siteLabel: { header: "Site Label", aliases: ["Label", "Site"] },
  address: { header: "Address", aliases: ["Address Line", "Site Address"] },
  city: { header: "City" },
  state: { header: "State" },
  postalCode: { header: "Postal Code", aliases: ["Postcode", "Zip"] },
  country: { header: "Country" },
  latitude: { header: "Latitude", aliases: ["Lat"] },
  longitude: { header: "Longitude", aliases: ["Lng", "Long"] },
};
const HEADERS = (Object.keys(COLS) as Key[]).map((k) => COLS[k].header);
const SHEET = "Customers";
const lower = (s: string) => s.trim().toLowerCase();
const same = (a: string, b: string) => lower(a) === lower(b);

type SiteValues = {
  label: string;
  addressLine: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude: string;
  longitude: string;
};
type SiteIn = { row: number; projectName: string; value: SiteValues };
type Group = {
  key: string;
  name: string;
  firstRow: number;
  type: CustomerType | undefined;
  email: string;
  phone: string;
  notes: string;
  sites: SiteIn[];
};

const FIELD_LABEL: Record<string, string> = {
  type: "Type",
  email: "Email",
  phone: "Phone",
  notes: "Notes",
  label: "Site label",
  city: "City",
  state: "State",
  postalCode: "Postal code",
  country: "Country",
  coordinates: "Pin (latitude, longitude)",
};

/** What the file would do, and the plan to do it. Nothing is written here. */
async function analyze(db: AppDb, rows: TableRow<Key>[]) {
  const invalid: ImportRowIssue[] = [];
  const groups = new Map<string, Group>();
  const seenSite = new Set<string>();

  for (const r of rows) {
    const bad = (reason: string) => invalid.push({ row: r.row, label: r.name || r.address, reason });
    const name = r.name.trim();
    if (!name) {
      bad("Customer Name is required.");
      continue;
    }
    const t = lower(r.type);
    const type: CustomerType | undefined = t === "individual" ? "INDIVIDUAL" : t === "business" ? "BUSINESS" : undefined;
    if (t && !type) {
      bad("Type must be Individual or Business.");
      continue;
    }
    const customer = updateCustomerSchema.safeParse({
      type: type ?? "BUSINESS",
      name,
      email: r.email,
      phone: r.phone,
      notes: r.notes,
    });
    if (!customer.success) {
      bad(customer.error.issues[0].message);
      continue;
    }
    const hasSite = [r.project, r.siteLabel, r.address, r.city, r.state, r.postalCode, r.country, r.latitude, r.longitude].some(
      (x) => x.trim() !== "",
    );
    let site: SiteIn | null = null;
    if (hasSite) {
      const project = r.project.trim();
      if (project.length > 120) {
        bad("Project must be 120 characters or fewer.");
        continue;
      }
      const parsed = addressSchema.safeParse({
        projectId: "",
        label: r.siteLabel,
        addressLine: r.address,
        city: r.city,
        state: r.state,
        postalCode: r.postalCode,
        country: r.country,
        latitude: r.latitude,
        longitude: r.longitude,
      });
      if (!parsed.success) {
        bad(parsed.error.issues[0].message);
        continue;
      }
      const siteKey = `${lower(name)}|${lower(project)}|${lower(parsed.data.addressLine)}`;
      if (seenSite.has(siteKey)) {
        bad(`This site is listed twice for ${name}.`);
        continue;
      }
      seenSite.add(siteKey);
      const { projectId: _ignored, ...value } = parsed.data;
      void _ignored;
      site = { row: r.row, projectName: project, value: value as SiteValues };
    }

    const key = lower(name);
    const g = groups.get(key) ?? {
      key,
      name,
      firstRow: r.row,
      type: undefined,
      email: "",
      phone: "",
      notes: "",
      sites: [],
    };
    g.type ??= type;
    g.email ||= customer.data.email;
    g.phone ||= customer.data.phone;
    g.notes ||= customer.data.notes;
    if (site) g.sites.push(site);
    groups.set(key, g);
  }

  // Customers that exist already (name matched without caring about capital letters).
  const names = await db.customer.findMany({ select: { id: true, name: true } });
  const idOf = new Map(names.map((c) => [lower(c.name), c.id]));
  const existing = await db.customer.findMany({
    where: { id: { in: [...groups.keys()].map((k) => idOf.get(k)).filter((x): x is string => !!x) } },
    select: {
      id: true,
      type: true,
      name: true,
      email: true,
      phone: true,
      notes: true,
      projects: { where: { deletedAt: null }, select: { id: true, name: true } },
      addresses: {
        where: { deletedAt: null },
        select: {
          id: true,
          projectId: true,
          label: true,
          addressLine: true,
          city: true,
          state: true,
          postalCode: true,
          country: true,
          latitude: true,
          longitude: true,
        },
      },
    },
  });
  const byId = new Map(existing.map((c) => [c.id, c]));

  const choices: ImportChoice[] = [];
  const plan = {
    customers: [] as { id: string; g: Group }[],
    projects: [] as { id: string; customerId: string; name: string }[],
    sites: [] as { customerId: string; projectId: string | null; value: SiteValues }[],
    customerUpdates: new Map<string, { id: string; data: Prisma.CustomerUncheckedUpdateInput }>(),
    siteUpdates: new Map<string, { id: string; data: Prisma.ServiceAddressUncheckedUpdateInput }>(),
  };
  let unchanged = 0;
  let newProjects = 0;
  let newSites = 0;

  for (const g of groups.values()) {
    const customerId = idOf.get(g.key);
    const have = customerId ? byId.get(customerId) : undefined;

    if (!have) {
      if (g.sites.length === 0) {
        invalid.push({ row: g.firstRow, label: g.name, reason: "A new customer needs at least one address." });
        continue;
      }
      const id = randomUUID();
      plan.customers.push({ id, g });
      const projectIds = new Map<string, string>();
      for (const s of g.sites) {
        let projectId: string | null = null;
        if (s.projectName) {
          const pk = lower(s.projectName);
          projectId = projectIds.get(pk) ?? null;
          if (!projectId) {
            projectId = randomUUID();
            projectIds.set(pk, projectId);
            plan.projects.push({ id: projectId, customerId: id, name: s.projectName });
            newProjects++;
          }
        }
        plan.sites.push({ customerId: id, projectId, value: s.value });
        newSites++;
      }
      continue;
    }

    // An existing customer: a blank cell never erases what is stored; only filled cells that differ are offered.
    const changes: ImportChange[] = [];
    const data: Prisma.CustomerUncheckedUpdateInput = {};
    if (g.type && g.type !== have.type) {
      changes.push({ field: FIELD_LABEL.type, old: CUSTOMER_TYPE_LABEL[have.type], new: CUSTOMER_TYPE_LABEL[g.type] });
      data.type = g.type;
    }
    if (g.email && !same(g.email, have.email ?? "")) {
      changes.push({ field: FIELD_LABEL.email, old: have.email ?? "", new: g.email });
      data.email = g.email;
    }
    if (g.phone && g.phone !== (have.phone ?? "")) {
      changes.push({ field: FIELD_LABEL.phone, old: have.phone ?? "", new: g.phone });
      data.phone = g.phone;
    }
    if (g.notes && g.notes !== (have.notes ?? "")) {
      changes.push({ field: FIELD_LABEL.notes, old: have.notes ?? "", new: g.notes });
      data.notes = g.notes;
    }
    if (changes.length > 0) {
      const key = `c|${g.key}`;
      choices.push({ key, row: g.firstRow, label: g.name, what: "Customer", changes });
      plan.customerUpdates.set(key, { id: have.id, data });
    } else if (g.sites.length === 0) {
      unchanged++;
    }

    const projectIds = new Map(have.projects.map((p) => [lower(p.name), p.id]));
    const projectNameOf = new Map(have.projects.map((p) => [p.id, lower(p.name)]));
    for (const s of g.sites) {
      const pk = lower(s.projectName);
      const found = have.addresses.find(
        (a) => (a.projectId ? (projectNameOf.get(a.projectId) ?? "") : "") === pk && same(a.addressLine, s.value.addressLine),
      );
      if (!found) {
        let projectId: string | null = null;
        if (s.projectName) {
          projectId = projectIds.get(pk) ?? null;
          if (!projectId) {
            projectId = randomUUID();
            projectIds.set(pk, projectId);
            plan.projects.push({ id: projectId, customerId: have.id, name: s.projectName });
            newProjects++;
          }
        }
        plan.sites.push({ customerId: have.id, projectId, value: s.value });
        newSites++;
        continue;
      }
      const siteChanges: ImportChange[] = [];
      const siteData: Prisma.ServiceAddressUncheckedUpdateInput = {};
      for (const f of ["label", "city", "state", "postalCode", "country"] as const) {
        const incoming = s.value[f];
        if (incoming && incoming !== (found[f] ?? "")) {
          siteChanges.push({ field: FIELD_LABEL[f], old: found[f] ?? "", new: incoming });
          siteData[f] = incoming;
        }
      }
      if (s.value.latitude && s.value.longitude) {
        const lat = Number(s.value.latitude);
        const lng = Number(s.value.longitude);
        const oldLat = found.latitude == null ? null : Number(found.latitude);
        const oldLng = found.longitude == null ? null : Number(found.longitude);
        if (lat !== oldLat || lng !== oldLng) {
          siteChanges.push({
            field: FIELD_LABEL.coordinates,
            old: oldLat == null || oldLng == null ? "" : `${oldLat}, ${oldLng}`,
            new: `${lat}, ${lng}`,
          });
          siteData.latitude = new Prisma.Decimal(s.value.latitude);
          siteData.longitude = new Prisma.Decimal(s.value.longitude);
        }
      }
      if (siteChanges.length === 0) {
        unchanged++;
        continue;
      }
      const key = `s|${g.key}|${pk}|${lower(s.value.addressLine)}`;
      choices.push({
        key,
        row: s.row,
        label: `${g.name} › ${s.value.addressLine}`,
        what: "Site",
        changes: siteChanges,
      });
      plan.siteUpdates.set(key, { id: found.id, data: siteData });
    }
  }

  const report: ImportReport = {
    total: rows.length,
    added: [
      { label: "new customers", count: plan.customers.length },
      { label: "new projects", count: newProjects },
      { label: "new sites", count: newSites },
    ],
    unchangedCount: unchanged,
    choices,
    invalid,
  };
  return { report, plan };
}

const chunks = <T>(items: T[], size = 1000) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

async function load(file: File) {
  return readTable(await readUpload(file), SHEET, COLS, "The file has no customers. Fill the rows under the header.");
}

export const customersExcel = {
  /** Reads and checks an uploaded file without saving anything. */
  async preview(db: AppDb, file: File): Promise<ImportReport> {
    return (await analyze(db, await load(file))).report;
  },

  /**
   * Saves new customers, projects and sites. `update` lists the keys (of the choices) whose stored values the file's
   * values replace; every other choice keeps its old values.
   */
  async import(db: AppDb, actor: CurrentUser, file: File, update: string[]): Promise<ImportOutcome> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    const companyId = actor.companyId;
    const { report, plan } = await analyze(db, await load(file));
    const chosen = update.filter((k) => plan.customerUpdates.has(k) || plan.siteUpdates.has(k));
    await db.$withTx(async () => {
      for (const part of chunks(plan.customers)) {
        await db.customer.createMany({
          data: part.map(({ id, g }) => ({
            id,
            companyId,
            type: g.type ?? "BUSINESS",
            name: g.name,
            email: nullIfEmpty(g.email),
            phone: nullIfEmpty(g.phone),
            notes: nullIfEmpty(g.notes),
          })),
        });
      }
      for (const part of chunks(plan.projects)) {
        await db.project.createMany({ data: part.map((p) => ({ ...p, companyId })) });
      }
      for (const part of chunks(plan.sites)) {
        await db.serviceAddress.createMany({
          data: part.map((s) => ({
            companyId,
            customerId: s.customerId,
            projectId: s.projectId,
            label: nullIfEmpty(s.value.label),
            addressLine: s.value.addressLine,
            city: nullIfEmpty(s.value.city),
            state: nullIfEmpty(s.value.state),
            postalCode: nullIfEmpty(s.value.postalCode),
            country: nullIfEmpty(s.value.country),
            latitude: s.value.latitude ? new Prisma.Decimal(s.value.latitude) : null,
            longitude: s.value.longitude ? new Prisma.Decimal(s.value.longitude) : null,
          })),
        });
      }
      for (const k of chosen) {
        const c = plan.customerUpdates.get(k);
        if (c) await db.customer.update({ where: { id: c.id }, data: c.data });
        const s = plan.siteUpdates.get(k);
        if (s) await db.serviceAddress.update({ where: { id: s.id }, data: s.data });
      }
    });
    const parts: string[] = [];
    for (const a of report.added) if (a.count > 0) parts.push(`${a.count} ${a.label}`);
    if (chosen.length) parts.push(`${chosen.length} updated`);
    const kept = report.choices.length - chosen.length;
    if (kept > 0) parts.push(`${kept} kept as before`);
    if (report.invalid.length) parts.push(`${report.invalid.length} rows skipped`);
    return { message: parts.length ? parts.join(", ") : "Nothing to save", invalid: report.invalid };
  },

  /** The example file with dummy rows, in the layout the import reads. */
  async sample(): Promise<Buffer> {
    const row = (v: Partial<Record<Key, string>>) => (Object.keys(COLS) as Key[]).map((k) => v[k] ?? "");
    return buildWorkbook(
      {
        name: SHEET,
        headers: HEADERS,
        widths: [26, 12, 26, 16, 24, 20, 22, 36, 14, 14, 14, 14, 12, 12],
        textColumns: [4, 11],
        rows: [
          row({
            name: "Magnum Logistics",
            type: "Business",
            email: "fleet@magnum.example",
            phone: "03001234567",
            notes: "Fleet of 40 trucks",
            project: "Lahore Fleet",
            siteLabel: "Main yard",
            address: "Plot 14, Industrial Estate",
            city: "Lahore",
            state: "Punjab",
            postalCode: "54000",
            country: "Pakistan",
            latitude: "31.5204",
            longitude: "74.3587",
          }),
          row({
            name: "Magnum Logistics",
            project: "Lahore Fleet",
            siteLabel: "Workshop",
            address: "12 Ferozepur Road",
            city: "Lahore",
            state: "Punjab",
            country: "Pakistan",
          }),
          row({
            name: "Drift Vans",
            type: "Business",
            email: "ops@driftvans.example",
            phone: "03217654321",
            project: "Drift Vans",
            address: "Warehouse 3, Port Qasim",
            city: "Karachi",
            state: "Sindh",
            country: "Pakistan",
          }),
          row({
            name: "Ali Raza",
            type: "Individual",
            phone: "03331112233",
            address: "House 21, Street 5, Gulshan",
            city: "Karachi",
            state: "Sindh",
            country: "Pakistan",
          }),
        ],
      },
      [
        "How to fill the Customers sheet",
        "One row per site. A customer with two sites uses two rows with the same Customer Name; the customer details (Type, Email, Phone, Notes) are read from the first row.",
        "Customer Name: required. A customer that already exists (same name, capital letters ignored) is matched, not duplicated.",
        "Type: Individual or Business. Empty means Business for a new customer; an existing customer keeps its type.",
        "Project: optional, for example Lahore Fleet. A project that does not exist yet is created for this customer.",
        "Address: required for a site. A new customer needs at least one address.",
        "Latitude and Longitude: fill both or leave both empty. Decimal numbers, for example 31.5204 and 74.3587.",
        "Phone and Postal Code: format the columns as Text so Excel keeps the leading zero.",
        "A cell left empty never erases what is already stored. If a filled cell differs from what is stored, you are asked to keep the old value or use the new one.",
        "At most 5,000 rows and 5 MB per file. The columns can be in any order. The rows in the Customers sheet are dummy examples, not real customers.",
      ],
    );
  },

  /** One row per site (a customer without a site gets one row), in the layout the import reads. */
  async export(db: AppDb, q: Pick<CustomerListQuery, "type" | "search" | "from" | "to">): Promise<Buffer> {
    const customers = await db.customer.findMany({
      where: { AND: [customerListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: { name: "asc" },
      take: EXPORT_MAX_ROWS + 1,
      select: {
        type: true,
        name: true,
        email: true,
        phone: true,
        notes: true,
        addresses: {
          where: { deletedAt: null },
          orderBy: [{ project: { name: "asc" } }, { createdAt: "asc" }],
          select: {
            label: true,
            addressLine: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
            latitude: true,
            longitude: true,
            project: { select: { name: true, deletedAt: true } },
          },
        },
      },
    });
    if (customers.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} customers match. Narrow the search and export again.`);
    }
    const out: (string | number | null)[][] = [];
    for (const c of customers) {
      const head = [c.name, CUSTOMER_TYPE_LABEL[c.type], c.email ?? "", c.phone ?? "", c.notes ?? ""];
      if (c.addresses.length === 0) out.push([...head, "", "", "", "", "", "", "", "", ""]);
      for (const a of c.addresses) {
        out.push([
          ...head,
          a.project && !a.project.deletedAt ? a.project.name : "",
          a.label ?? "",
          a.addressLine,
          a.city ?? "",
          a.state ?? "",
          a.postalCode ?? "",
          a.country ?? "",
          a.latitude == null ? "" : Number(a.latitude),
          a.longitude == null ? "" : Number(a.longitude),
        ]);
      }
    }
    return buildWorkbook({
      name: SHEET,
      headers: HEADERS,
      widths: [26, 12, 26, 16, 24, 20, 22, 36, 14, 14, 14, 14, 12, 12],
      textColumns: [4, 11],
      rows: out,
    });
  },
};
