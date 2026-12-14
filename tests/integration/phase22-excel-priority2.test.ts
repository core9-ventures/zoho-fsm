/**
 * Excel import and export of the service catalog, users and service requests.
 * Needs the database (npm run db:setup).
 */
import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { permissionForApi } from "@/lib/permissions";
import { catalogExcel } from "@/modules/catalog";
import { requestsExcel } from "@/modules/requests";
import { usersExcel } from "@/modules/users";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const tag = `T22-${Date.now().toString(36).toUpperCase()}`;
const imeiT = `95${Date.now()}`.slice(0, 15).padEnd(15, "3");
const mail = (n: string) => `${tag.toLowerCase()}-${n}@t22.example`;

let companyId: string;
let admin: CurrentUser;
let db: AppDb;
let customerName: string;

const asUser = (u: { id: string; role: string; companyId: string | null; fullName: string; email: string }) =>
  ({ id: u.id, role: u.role, customRoleId: null, customRoleName: null, permissions: [], companyId: u.companyId, fullName: u.fullName, email: u.email, via: "session" }) as CurrentUser;

async function book(sheet: string, headers: string[], rows: string[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return new File([Buffer.from(await wb.xlsx.writeBuffer())], "file.xlsx");
}
const asFile = (buf: Buffer) => new File([new Uint8Array(buf)], "export.xlsx");
async function cells(buf: Buffer, sheet: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(buf).buffer);
  const out: string[][] = [];
  wb.getWorksheet(sheet)!.eachRow((r) => out.push((r.values as ExcelJS.CellValue[]).slice(1).map((c) => String(c ?? ""))));
  return out;
}
const rowOf = (headers: string[], v: Record<string, string>) => headers.map((h) => v[h] ?? "");

beforeAll(async () => {
  const a = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  companyId = a.companyId!;
  admin = asUser(a);
  db = createDb(tenantContext(companyId, a.id));
  customerName = `${tag} Customer`;
  const c = await owner.customer.create({ data: { companyId, name: customerName, type: "BUSINESS" } });
  const site = await owner.serviceAddress.create({ data: { companyId, customerId: c.id, addressLine: `${tag} Yard 1` } });
  await owner.asset.create({ data: { companyId, customerId: c.id, addressId: site.id, name: `${tag} Truck`, imei: imeiT } });
});

afterAll(async () => {
  await owner.serviceRequest.deleteMany({ where: { companyId, title: { startsWith: tag } } });
  await owner.asset.deleteMany({ where: { companyId, name: { startsWith: tag } } });
  await owner.serviceAddress.deleteMany({ where: { companyId, addressLine: { startsWith: tag } } });
  await owner.customer.deleteMany({ where: { companyId, name: { startsWith: tag } } });
  await owner.serviceItem.deleteMany({ where: { companyId, name: { startsWith: tag } } });
  const users = await owner.user.findMany({ where: { companyId, email: { contains: tag.toLowerCase() } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await owner.technicianProfile.deleteMany({ where: { userId: { in: ids } } });
  await owner.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await owner.user.deleteMany({ where: { id: { in: ids } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("permissions of the Excel routes", () => {
  it("an import needs create on the module; an export needs view", () => {
    expect(permissionForApi("/api/v1/service-items/import", "POST")).toBe("catalog:create");
    expect(permissionForApi("/api/v1/users/import", "POST")).toBe("users:create");
    expect(permissionForApi("/api/v1/requests/import", "POST")).toBe("requests:create");
    expect(permissionForApi("/api/v1/service-items/export", "GET")).toBe("catalog:view");
    expect(permissionForApi("/api/v1/users/sample", "GET")).toBe("users:view");
    expect(permissionForApi("/api/v1/requests/export", "GET")).toBe("requests:view");
  });
});

describe("service catalog", () => {
  const H = ["Name", "Type", "SKU", "Unit Price", "Tax %", "Stock Qty", "Active"];

  it("the sample is valid", async () => {
    const sample = await catalogExcel.sample();
    expect((await cells(sample, "Catalog"))[0]).toEqual(H);
    const report = await catalogExcel.preview(db, asFile(sample));
    expect(report.invalid).toEqual([]);
    expect(report.total).toBe(6);
  });

  it("reports wrong rows, saves new items, and a changed stock or price is a choice", async () => {
    const file = await book("Catalog", H, [
      rowOf(H, { Name: `${tag} Install`, Type: "Service", SKU: `${tag}-S`, "Unit Price": "3,500", "Tax %": "16" }),
      rowOf(H, { Name: `${tag} Tracker`, Type: "Part", SKU: `${tag}-P`, "Unit Price": "18500", "Tax %": "16", "Stock Qty": "40" }),
      rowOf(H, { Name: `${tag} Bad type`, Type: "Gadget" }),
      rowOf(H, { Name: `${tag} Bad price`, Type: "Part", "Unit Price": "12.345" }),
      rowOf(H, { Name: `${tag} Dup`, Type: "Part", SKU: `${tag}-p` }),
    ]);
    const report = await catalogExcel.preview(db, file);
    expect(report.added[0].count).toBe(2);
    expect(report.invalid.map((i) => i.row)).toEqual([4, 5, 6]);
    await catalogExcel.import(db, admin, file, []);
    const tracker = await owner.serviceItem.findFirstOrThrow({ where: { companyId, sku: `${tag}-P` } });
    expect(Number(tracker.stockQty)).toBe(40);
    expect(Number((await owner.serviceItem.findFirstOrThrow({ where: { companyId, sku: `${tag}-S` } })).unitPrice)).toBe(3500);

    const edited = await book("Catalog", H, [
      rowOf(H, { Name: `${tag} Tracker`, Type: "Part", SKU: `${tag}-P`, "Stock Qty": "25", Active: "No" }),
    ]);
    const r2 = await catalogExcel.preview(db, edited);
    expect(r2.choices[0].changes.map((c) => c.field).sort()).toEqual(["Active", "Stock qty"]);
    await catalogExcel.import(db, admin, edited, []);
    expect(Number((await owner.serviceItem.findFirstOrThrow({ where: { id: tracker.id } })).stockQty)).toBe(40);
    await catalogExcel.import(db, admin, edited, [r2.choices[0].key]);
    const after = await owner.serviceItem.findFirstOrThrow({ where: { id: tracker.id } });
    expect(Number(after.stockQty)).toBe(25);
    expect(after.isActive).toBe(false);
    expect(Number(after.unitPrice)).toBe(18500);
  });

  it("exports the items, and the export can be uploaded again", async () => {
    const buf = await catalogExcel.export(db, { search: tag, status: "all" });
    const rows = await cells(buf, "Catalog");
    expect(rows[0].slice(0, 7)).toEqual(H);
    expect(rows.slice(1)).toHaveLength(2);
    const report = await catalogExcel.preview(db, asFile(buf));
    expect(report.invalid).toEqual([]);
    expect(report.choices).toEqual([]);
  });
});

describe("users", () => {
  const H = ["Full Name", "Email", "Phone", "Role", "Custom Role", "Password", "Skills", "Hourly Rate", "Work Start", "Work End", "Working Days", "Color"];

  it("the sample is valid", async () => {
    const sample = await usersExcel.sample();
    expect((await cells(sample, "Users"))[0]).toEqual(H);
    const report = await usersExcel.preview(db, admin, asFile(sample));
    // The sample's example addresses may already exist in a database that has run this before; none may be wrong.
    expect(report.invalid).toEqual([]);
  });

  it("refuses a file of more than 200 users", async () => {
    const many = Array.from({ length: 201 }, (_, i) => rowOf(H, { "Full Name": `U${i}`, Email: `u${i}@x.example`, Role: "Dispatcher", Password: "Welcome#2026" }));
    await expect(usersExcel.preview(db, admin, await book("Users", H, many))).rejects.toBeInstanceOf(BadRequestError);
  });

  it("reports wrong rows, creates users that can sign in, and does not touch role or password of an existing user", async () => {
    const file = await book("Users", H, [
      rowOf(H, { "Full Name": "Tech One", Email: mail("a"), Phone: "0300111", Role: "Technician", Password: "Welcome#2026", Skills: "GPS installation, Dashcam", "Hourly Rate": "800", "Working Days": "Mon, Tue, Wed" }),
      rowOf(H, { "Full Name": "Dispatch One", Email: mail("b"), Role: "Dispatcher", Password: "Welcome#2026" }),
      rowOf(H, { "Full Name": "Weak", Email: mail("c"), Role: "Dispatcher", Password: "password" }),
      rowOf(H, { "Full Name": "No password", Email: mail("d"), Role: "Dispatcher" }),
      rowOf(H, { "Full Name": "No role", Email: mail("e"), Password: "Welcome#2026" }),
      rowOf(H, { "Full Name": "Bad mail", Email: "nope", Role: "Dispatcher", Password: "Welcome#2026" }),
      rowOf(H, { "Full Name": "Bad day", Email: mail("f"), Role: "Technician", Password: "Welcome#2026", "Working Days": "Funday" }),
      rowOf(H, { "Full Name": "Twice", Email: mail("A").toUpperCase(), Role: "Dispatcher", Password: "Welcome#2026" }),
      rowOf(H, { "Full Name": "Unknown custom", Email: mail("g"), Role: "Dispatcher", "Custom Role": "Nope", Password: "Welcome#2026" }),
    ]);
    const report = await usersExcel.preview(db, admin, file);
    expect(report.added[0].count).toBe(2);
    expect(report.invalid.map((i) => i.row)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(await owner.user.count({ where: { companyId, email: { contains: tag.toLowerCase() } } })).toBe(0);

    await usersExcel.import(db, admin, file, []);
    const tech = await owner.user.findFirstOrThrow({ where: { companyId, email: mail("a") }, include: { technicianProfile: true } });
    expect(tech.role).toBe("TECHNICIAN");
    expect(tech.passwordHash).not.toContain("Welcome");
    expect(tech.technicianProfile?.skills).toEqual(["GPS installation", "Dashcam"]);
    expect(tech.technicianProfile?.workingDays).toEqual(["MON", "TUE", "WED"]);
    expect(Number(tech.technicianProfile?.hourlyRate)).toBe(800);
    expect(await owner.technicianProfile.count({ where: { userId: (await owner.user.findFirstOrThrow({ where: { companyId, email: mail("b") } })).id } })).toBe(0);

    const edited = await book("Users", H, [
      rowOf(H, { "Full Name": "Tech One Renamed", Email: mail("a"), Role: "Admin", Password: "Different#2026", "Hourly Rate": "950" }),
      rowOf(H, { "Full Name": "Dispatch One", Email: mail("b") }),
    ]);
    const r2 = await usersExcel.preview(db, admin, edited);
    expect(r2.added[0].count).toBe(0);
    expect(r2.unchangedCount).toBe(1);
    expect(r2.choices).toHaveLength(1);
    expect(r2.choices[0].changes.map((c) => c.field).sort()).toEqual(["Full name", "Hourly rate"]);
    await usersExcel.import(db, admin, edited, []);
    expect((await owner.user.findFirstOrThrow({ where: { id: tech.id } })).fullName).toBe("Tech One");
    await usersExcel.import(db, admin, edited, [r2.choices[0].key]);
    const after = await owner.user.findFirstOrThrow({ where: { id: tech.id }, include: { technicianProfile: true } });
    expect(after.fullName).toBe("Tech One Renamed");
    expect(after.role).toBe("TECHNICIAN");
    expect(after.passwordHash).toBe(tech.passwordHash);
    expect(Number(after.technicianProfile?.hourlyRate)).toBe(950);
    expect(after.technicianProfile?.skills).toEqual(["GPS installation", "Dashcam"]);
  });

  it("exports users without passwords, and the export can be uploaded again", async () => {
    const buf = await usersExcel.export(db, { search: tag.toLowerCase(), status: "all" });
    const rows = await cells(buf, "Users");
    expect(rows[0]).not.toContain("Password");
    expect(rows[0]).toContain("Status");
    expect(rows.slice(1)).toHaveLength(2);
    const report = await usersExcel.preview(db, admin, asFile(buf));
    expect(report.invalid).toEqual([]);
    expect(report.choices).toEqual([]);
  });
});

describe("service requests", () => {
  const H = ["Zoho Ticket", "Customer Name", "Site", "Asset", "Title", "Description", "Priority", "Source", "Category", "Contact Name", "Contact Phone", "Contact Email", "Preferred Visit"];

  it("the sample has the headers the import reads", async () => {
    const sample = await requestsExcel.sample();
    const rows = await cells(sample, "Requests");
    expect(rows[0]).toEqual(H);
    expect(rows).toHaveLength(4);
  });

  it("reports wrong rows, saves numbered requests, and a changed ticket is a choice", async () => {
    const file = await book("Requests", H, [
      rowOf(H, { "Zoho Ticket": `${tag}-1`, "Customer Name": customerName, Site: `${tag} Yard 1`, Asset: imeiT, Title: `${tag} Tracker offline`, Priority: "High", Source: "Email", Category: "Repair / fault", "Preferred Visit": "2026-12-12 10:00" }),
      rowOf(H, { "Customer Name": customerName, Title: `${tag} No ticket`, Priority: "low", Source: "walk-in" }),
      rowOf(H, { "Customer Name": `${tag} Nobody`, Title: `${tag} Unknown customer` }),
      rowOf(H, { "Customer Name": customerName, Site: "No such site", Title: `${tag} Unknown site` }),
      rowOf(H, { "Customer Name": customerName, Asset: "No such asset", Title: `${tag} Unknown asset` }),
      rowOf(H, { "Customer Name": customerName, Title: `${tag} Bad priority`, Priority: "Urgent" }),
      rowOf(H, { "Customer Name": customerName, Title: `${tag} Bad mail`, "Contact Email": "nope" }),
      rowOf(H, { "Customer Name": customerName, Title: "" }),
    ]);
    const report = await requestsExcel.preview(db, admin, file);
    expect(report.added[0].count).toBe(2);
    expect(report.invalid.map((i) => i.row)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(await owner.serviceRequest.count({ where: { companyId, title: { startsWith: tag } } })).toBe(0);

    await requestsExcel.import(db, admin, file, []);
    const made = await owner.serviceRequest.findMany({ where: { companyId, title: { startsWith: tag } }, orderBy: { number: "asc" } });
    expect(made).toHaveLength(2);
    const [a, b] = made;
    expect(Number(b.number.slice(3))).toBe(Number(a.number.slice(3)) + 1);
    expect(a.title).toBe(`${tag} Tracker offline`);
    expect(a.priority).toBe("HIGH");
    expect(a.source).toBe("EMAIL");
    expect(a.category).toBe("REPAIR");
    expect(a.status).toBe("NEW");
    expect(a.addressId).not.toBeNull();
    expect(a.assetId).not.toBeNull();
    expect(a.preferredAt).not.toBeNull();
    expect(b.priority).toBe("LOW");
    expect(b.source).toBe("WALK_IN");

    const edited = await book("Requests", H, [
      rowOf(H, { "Zoho Ticket": `${tag}-1`.toLowerCase(), "Customer Name": customerName, Title: `${tag} Tracker offline`, Priority: "Medium", "Contact Name": "Imran" }),
    ]);
    const r2 = await requestsExcel.preview(db, admin, edited);
    expect(r2.added[0].count).toBe(0);
    expect(r2.choices[0].changes.map((c) => c.field).sort()).toEqual(["Contact name", "Priority"]);
    await requestsExcel.import(db, admin, edited, []);
    expect((await owner.serviceRequest.findFirstOrThrow({ where: { id: a.id } })).priority).toBe("HIGH");
    await requestsExcel.import(db, admin, edited, [r2.choices[0].key]);
    const after = await owner.serviceRequest.findFirstOrThrow({ where: { id: a.id } });
    expect(after.priority).toBe("MEDIUM");
    expect(after.contactName).toBe("Imran");
    expect(after.category).toBe("REPAIR");

    // A closed request is never changed by an import.
    await owner.serviceRequest.update({ where: { id: a.id }, data: { status: "CANCELLED" } });
    const r3 = await requestsExcel.preview(db, admin, edited);
    expect(r3.choices).toEqual([]);
    expect(r3.unchangedCount).toBe(1);
  });

  it("exports the requests, and the export can be uploaded again without duplicates", async () => {
    const buf = await requestsExcel.export(db, admin, { status: "all", search: tag });
    const rows = await cells(buf, "Requests");
    expect(rows[0].slice(0, 13)).toEqual(H);
    expect(rows[0].slice(13)).toEqual(["Request No", "Status", "Created At"]);
    expect(rows.slice(1)).toHaveLength(2);
    const report = await requestsExcel.preview(db, admin, asFile(buf));
    expect(report.invalid).toEqual([]);
    // The ticketless request is added again (a row without a ticket number cannot be matched); the ticketed one is not.
    expect(report.added[0].count).toBe(1);
  });
});
