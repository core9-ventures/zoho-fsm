/**
 * Excel import and export of customers (with projects and sites), assets, installations and the device stock.
 * Needs the database (npm run db:setup).
 */
import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { permissionForApi } from "@/lib/permissions";
import { assetsExcel } from "@/modules/assets";
import { customersExcel } from "@/modules/customers";
import { devicesExcel } from "@/modules/devices";
import { installationsExcel } from "@/modules/installations";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const tag = `T21-${Date.now().toString(36).toUpperCase()}`;
const imeiA = `97${Date.now()}`.slice(0, 15).padEnd(15, "1");
const imeiB = `96${Date.now()}`.slice(0, 15).padEnd(15, "2");

let companyId: string;
let dispatcher: CurrentUser;
let db: AppDb;

const asUser = (u: { id: string; role: string; companyId: string | null; fullName: string; email: string }) =>
  ({ id: u.id, role: u.role, customRoleId: null, customRoleName: null, permissions: [], companyId: u.companyId, fullName: u.fullName, email: u.email, via: "session" }) as CurrentUser;

const CUSTOMER_HEADERS = ["Customer Name", "Type", "Email", "Phone", "Notes", "Project", "Site Label", "Address", "City", "State", "Postal Code", "Country", "Latitude", "Longitude"];
const ASSET_HEADERS = ["Customer Name", "Site", "Vehicle No", "Category", "Brand", "Model", "IMEI", "Install Date", "Warranty Ends", "Status"];

async function book(sheet: string, headers: string[], rows: string[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return new File([Buffer.from(await wb.xlsx.writeBuffer())], "file.xlsx");
}
const asFile = (buf: Buffer) => new File([new Uint8Array(buf)], "export.xlsx");
const customerRow = (v: Partial<Record<(typeof CUSTOMER_HEADERS)[number], string>>) => CUSTOMER_HEADERS.map((h) => v[h] ?? "");
const assetRow = (v: Partial<Record<(typeof ASSET_HEADERS)[number], string>>) => ASSET_HEADERS.map((h) => v[h] ?? "");

async function cells(buf: Buffer, sheet?: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(buf).buffer);
  const ws = sheet ? wb.getWorksheet(sheet)! : wb.worksheets[0];
  const out: string[][] = [];
  ws.eachRow((r) => out.push((r.values as ExcelJS.CellValue[]).slice(1).map((c) => String(c ?? ""))));
  return out;
}

beforeAll(async () => {
  const d = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  companyId = d.companyId!;
  dispatcher = asUser(d);
  db = createDb(tenantContext(companyId, d.id));
});

afterAll(async () => {
  const mine = await owner.customer.findMany({ where: { companyId, name: { startsWith: tag } }, select: { id: true } });
  const ids = mine.map((c) => c.id);
  await owner.asset.deleteMany({ where: { companyId, customerId: { in: ids } } });
  await owner.serviceAddress.deleteMany({ where: { companyId, customerId: { in: ids } } });
  await owner.project.deleteMany({ where: { companyId, customerId: { in: ids } } });
  await owner.customer.deleteMany({ where: { id: { in: ids } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("permissions of the Excel routes", () => {
  it("an import needs create; an export or a sample needs view", () => {
    expect(permissionForApi("/api/v1/customers/import", "POST")).toBe("customers:create");
    expect(permissionForApi("/api/v1/assets/import", "POST")).toBe("assets:create");
    expect(permissionForApi("/api/v1/customers/export", "GET")).toBe("customers:view");
    expect(permissionForApi("/api/v1/assets/sample", "GET")).toBe("assets:view");
    expect(permissionForApi("/api/v1/installations/export", "GET")).toBe("installations:view");
    expect(permissionForApi("/api/v1/devices/export", "GET")).toBe("devices:view");
  });
});

describe("customers: sample, check, import, export", () => {
  const name = `${tag} Magnum`;

  it("the sample file is valid and has the headers the import reads", async () => {
    const sample = await customersExcel.sample();
    const rows = await cells(sample, "Customers");
    expect(rows[0]).toEqual(CUSTOMER_HEADERS);
    const report = await customersExcel.preview(db, asFile(sample));
    expect(report.invalid).toEqual([]);
    expect(report.total).toBe(4);
    // Nothing is written by a check.
    expect(await owner.customer.count({ where: { companyId, name: "Ali Raza", createdAt: { gt: new Date(Date.now() - 60_000) } } })).toBe(0);
  });

  it("refuses a file without the Customer Name column, an empty file, or a file that is not Excel", async () => {
    await expect(customersExcel.preview(db, await book("Customers", ["Name2"], [["x"]]))).rejects.toBeInstanceOf(BadRequestError);
    await expect(customersExcel.preview(db, await book("Customers", CUSTOMER_HEADERS, []))).rejects.toBeInstanceOf(BadRequestError);
    await expect(customersExcel.preview(db, new File(["hello"], "x.xlsx"))).rejects.toBeInstanceOf(BadRequestError);
  });

  it("checks, then saves a new customer with a project and two sites, and reports the wrong rows", async () => {
    const file = await book("Customers", CUSTOMER_HEADERS, [
      customerRow({ "Customer Name": name, Type: "Business", Email: "ops@t21.example", Phone: "0300111", Project: "Fleet A", "Site Label": "Yard", Address: "Plot 1", City: "Lahore", Latitude: "31.5", Longitude: "74.3" }),
      customerRow({ "Customer Name": name, Project: "Fleet A", Address: "Plot 2" }),
      customerRow({ "Customer Name": name, Address: "Plot 1", Project: "Fleet A" }),
      customerRow({ "Customer Name": `${tag} NoSite` }),
      customerRow({ "Customer Name": `${tag} BadMail`, Email: "not-an-email", Address: "X" }),
      customerRow({ "Customer Name": `${tag} BadPin`, Address: "X", Latitude: "31.5" }),
      customerRow({ "Customer Name": `${tag} BadType`, Type: "Company", Address: "X" }),
    ]);
    const report = await customersExcel.preview(db, file);
    expect(report.added.map((a) => [a.label, a.count])).toEqual([
      ["new customers", 1],
      ["new projects", 1],
      ["new sites", 2],
    ]);
    expect(report.invalid.map((i) => i.row).sort()).toEqual([4, 5, 6, 7, 8]);
    expect(report.invalid.find((i) => i.row === 4)?.reason).toMatch(/listed twice/);
    expect(await owner.customer.count({ where: { companyId, name: { startsWith: tag } } })).toBe(0);

    const out = await customersExcel.import(db, dispatcher, file, []);
    expect(out.message).toMatch(/1 new customers/);
    const c = await owner.customer.findFirstOrThrow({ where: { companyId, name }, include: { projects: true, addresses: true } });
    expect(c.type).toBe("BUSINESS");
    expect(c.email).toBe("ops@t21.example");
    expect(c.projects.map((p) => p.name)).toEqual(["Fleet A"]);
    expect(c.addresses).toHaveLength(2);
    expect(c.addresses.every((a) => a.projectId === c.projects[0].id)).toBe(true);
    expect(Number(c.addresses.find((a) => a.addressLine === "Plot 1")!.latitude)).toBe(31.5);
  });

  it("the same file again changes nothing; a filled cell that differs is a choice, an empty cell is not", async () => {
    const same = await book("Customers", CUSTOMER_HEADERS, [
      customerRow({ "Customer Name": name.toUpperCase(), Project: "fleet a", Address: "plot 1" }),
    ]);
    const r1 = await customersExcel.preview(db, same);
    expect(r1.added.every((a) => a.count === 0)).toBe(true);
    expect(r1.choices).toEqual([]);
    expect(r1.unchangedCount).toBe(1);

    const edited = await book("Customers", CUSTOMER_HEADERS, [
      customerRow({ "Customer Name": name, Phone: "0322999", Project: "Fleet A", Address: "Plot 1", City: "Karachi" }),
    ]);
    const r2 = await customersExcel.preview(db, edited);
    expect(r2.choices.map((c) => c.what).sort()).toEqual(["Customer", "Site"]);
    expect(r2.choices.find((c) => c.what === "Customer")!.changes).toEqual([{ field: "Phone", old: "0300111", new: "0322999" }]);

    // Keep old: nothing changes.
    await customersExcel.import(db, dispatcher, edited, []);
    const kept = await owner.customer.findFirstOrThrow({ where: { companyId, name } });
    expect(kept.phone).toBe("0300111");
    // Use new for the customer only.
    const customerKey = r2.choices.find((c) => c.what === "Customer")!.key;
    await customersExcel.import(db, dispatcher, edited, [customerKey]);
    const after = await owner.customer.findFirstOrThrow({ where: { companyId, name }, include: { addresses: true } });
    expect(after.phone).toBe("0322999");
    expect(after.email).toBe("ops@t21.example");
    expect(after.addresses.find((a) => a.addressLine === "Plot 1")!.city).toBe("Lahore");
  });

  it("adds a new site and project to an existing customer", async () => {
    const file = await book("Customers", CUSTOMER_HEADERS, [customerRow({ "Customer Name": name, Project: "Fleet B", Address: "Plot 9" })]);
    const out = await customersExcel.import(db, dispatcher, file, []);
    expect(out.message).toMatch(/1 new projects, 1 new sites/);
    const c = await owner.customer.findFirstOrThrow({ where: { companyId, name }, include: { projects: true, addresses: true } });
    expect(c.projects.map((p) => p.name).sort()).toEqual(["Fleet A", "Fleet B"]);
    expect(c.addresses).toHaveLength(3);
  });

  it("exports one row per site and the export can be uploaded again", async () => {
    const buf = await customersExcel.export(db, { search: tag });
    const rows = await cells(buf, "Customers");
    expect(rows[0]).toEqual(CUSTOMER_HEADERS);
    expect(rows.slice(1).filter((r) => r[0] === name)).toHaveLength(3);
    const report = await customersExcel.preview(db, asFile(buf));
    expect(report.invalid).toEqual([]);
    expect(report.choices).toEqual([]);
    expect(report.added.every((a) => a.count === 0)).toBe(true);
  });
});

describe("assets: sample, check, import, export", () => {
  const customer = `${tag} Magnum`;

  it("the sample file has the headers the import reads", async () => {
    const rows = await cells(await assetsExcel.sample(), "Assets");
    expect(rows[0]).toEqual(ASSET_HEADERS);
    expect(rows).toHaveLength(4);
  });

  it("reports an unknown customer, an unknown site, a bad date or status and a duplicate IMEI", async () => {
    const file = await book("Assets", ASSET_HEADERS, [
      assetRow({ "Customer Name": `${tag} Nobody`, "Vehicle No": "A" }),
      assetRow({ "Customer Name": customer, Site: "No such site", "Vehicle No": "B" }),
      assetRow({ "Customer Name": customer, "Vehicle No": "C", "Install Date": "tomorrow" }),
      assetRow({ "Customer Name": customer, "Vehicle No": "D", Status: "Broken" }),
      assetRow({ "Customer Name": customer, "Vehicle No": "E", "Install Date": "2026-05-01", "Warranty Ends": "2026-01-01" }),
      assetRow({ "Customer Name": customer, "Vehicle No": "F", "IMEI": imeiA }),
      assetRow({ "Customer Name": customer, "Vehicle No": "G", "IMEI": imeiA }),
    ]);
    const report = await assetsExcel.preview(db, file);
    expect(report.added[0].count).toBe(1);
    expect(report.invalid.map((i) => i.row)).toEqual([2, 3, 4, 5, 6, 8]);
    expect(report.invalid[0].reason).toMatch(/Import the customers first/);
    expect(report.invalid[5].reason).toMatch(/listed twice/);
  });

  it("saves new assets, matches an IMEI later, and offers changed values as a choice", async () => {
    const file = await book("Assets", ASSET_HEADERS, [
      assetRow({ "Customer Name": customer, Site: "plot 2", "Vehicle No": `${tag} Hilux`, Category: "GPS tracker", Brand: "Magnum", "IMEI": imeiB, "Install Date": "04/11/2026", "Warranty Ends": "2027-11-04" }),
      assetRow({ "Customer Name": customer, "Vehicle No": `${tag} Hino`, Status: "In repair" }),
    ]);
    const out = await assetsExcel.import(db, dispatcher, file, []);
    expect(out.message).toMatch(/2 new assets/);
    const hilux = await owner.asset.findFirstOrThrow({ where: { companyId, imei: imeiB }, include: { address: true } });
    expect(hilux.address?.addressLine).toBe("Plot 2");
    expect(hilux.installDate?.toISOString().slice(0, 10)).toBe("2026-11-04");
    expect((await owner.asset.findFirstOrThrow({ where: { companyId, name: `${tag} Hino` } })).status).toBe("IN_REPAIR");

    const edited = await book("Assets", ASSET_HEADERS, [
      assetRow({ "Customer Name": customer, "Vehicle No": `${tag} Hilux`, "IMEI": imeiB, Brand: "Teltonika", Status: "Retired" }),
    ]);
    const report = await assetsExcel.preview(db, edited);
    expect(report.added[0].count).toBe(0);
    expect(report.choices).toHaveLength(1);
    expect(report.choices[0].changes.map((c) => c.field).sort()).toEqual(["Brand", "Status"]);

    await assetsExcel.import(db, dispatcher, edited, []);
    expect((await owner.asset.findFirstOrThrow({ where: { companyId, imei: imeiB } })).brand).toBe("Magnum");
    await assetsExcel.import(db, dispatcher, edited, [report.choices[0].key]);
    const updated = await owner.asset.findFirstOrThrow({ where: { companyId, imei: imeiB } });
    expect(updated.brand).toBe("Teltonika");
    expect(updated.status).toBe("RETIRED");
    expect(updated.category).toBe("GPS tracker");
  });

  it("exports the assets with their warranty state, and the export can be uploaded again", async () => {
    const buf = await assetsExcel.export(db, { search: tag }, "Asia/Karachi");
    const rows = await cells(buf, "Assets");
    expect(rows[0].slice(0, 10)).toEqual(ASSET_HEADERS);
    expect(rows[0].slice(10)).toEqual(["Warranty", "Last Service", "Work Orders"]);
    expect(rows.slice(1)).toHaveLength(2);
    const report = await assetsExcel.preview(db, asFile(buf));
    expect(report.invalid).toEqual([]);
    expect(report.choices).toEqual([]);
  });
});

describe("installations and device stock export", () => {
  it("exports the installations with the list's filters", async () => {
    const buf = await installationsExcel.export(db, dispatcher, { kind: "INSTALLATION" });
    const rows = await cells(buf, "Installations");
    expect(rows[0]).toEqual(["Date", "Type", "Vehicle No", "Customer", "Device ID", "SIM No", "IMEI", "Device Model", "Device Type", "City", "Location", "Status", "Technician", "Client Approved By", "Hold Reason", "Created At"]);
    expect(rows.slice(1).every((r) => r[1] === "New installation")).toBe(true);
  });

  it("exports the device stock in the columns the upload reads", async () => {
    const rows = await cells(await devicesExcel.export(db, {}), "Devices");
    expect(rows[0].slice(0, 4)).toEqual(["Device ID", "SIM No", "Device Model", "IMEI"]);
    expect(rows[0].slice(4)).toEqual(["Status", "Vehicle No", "Customer"]);
  });
});
