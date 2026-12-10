/**
 * Excel export of work orders, estimates, invoices and maintenance plans (export only: no import).
 * Needs the database (npm run db:setup).
 */
import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { permissionForApi } from "@/lib/permissions";
import { estimatesExcel } from "@/modules/estimates";
import { invoicesExcel } from "@/modules/invoices";
import { maintenanceExcel } from "@/modules/maintenance";
import { workOrdersExcel } from "@/modules/work-orders";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
let db: AppDb;
let companyId: string;
const tag = `T23-${Date.now().toString(36).toUpperCase()}`;

async function sheet(buf: Buffer, name: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(buf).buffer);
  const out: string[][] = [];
  wb.getWorksheet(name)!.eachRow((r) => out.push((r.values as ExcelJS.CellValue[]).slice(1).map((c) => String(c ?? ""))));
  return out;
}

beforeAll(async () => {
  const a = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  companyId = a.companyId!;
  db = createDb(tenantContext(companyId, a.id));
  const c = await owner.customer.create({ data: { companyId, name: `${tag} Customer`, type: "BUSINESS" } });
  await owner.workOrder.create({ data: { companyId, number: `${tag}-WO`, customerId: c.id, title: `${tag} job`, priority: "HIGH", status: "NEW", dueDate: new Date(Date.now() - 86_400_000) } });
  await owner.estimate.create({ data: { companyId, number: `${tag}-EST`, customerId: c.id, status: "SENT", subTotal: 100, tax: 16, total: 116 } });
  await owner.invoice.create({ data: { companyId, number: `${tag}-INV`, customerId: c.id, status: "SENT", subTotal: 100, tax: 16, total: 116, amountPaid: 40, issueDate: new Date("2026-01-01"), dueDate: new Date("2026-01-10") } });
  await owner.maintenancePlan.create({ data: { companyId, customerId: c.id, title: `${tag} plan`, frequency: "MONTHLY", startDate: new Date("2026-01-01"), nextDueDate: new Date("2027-01-01") } });
});

afterAll(async () => {
  await owner.maintenancePlan.deleteMany({ where: { companyId, title: { startsWith: tag } } });
  await owner.invoice.deleteMany({ where: { companyId, number: { startsWith: tag } } });
  await owner.estimate.deleteMany({ where: { companyId, number: { startsWith: tag } } });
  await owner.workOrder.deleteMany({ where: { companyId, number: { startsWith: tag } } });
  await owner.customer.deleteMany({ where: { companyId, name: { startsWith: tag } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("exports are viewing, and there is no import", () => {
  it("maps to view permissions", () => {
    expect(permissionForApi("/api/v1/work-orders/export", "GET")).toBe("workOrders:view");
    expect(permissionForApi("/api/v1/estimates/export", "GET")).toBe("estimates:view");
    expect(permissionForApi("/api/v1/invoices/export", "GET")).toBe("invoices:view");
    expect(permissionForApi("/api/v1/maintenance/export", "GET")).toBe("maintenance:view");
  });
});

describe("work orders", () => {
  it("exports the filtered list, with overdue marked", async () => {
    const rows = await sheet(await workOrdersExcel.export(db, { search: tag, status: undefined, sortBy: "createdAt", sortDir: "desc" }), "Work orders");
    expect(rows[0].slice(0, 3)).toEqual(["Work Order No", "Title", "Customer"]);
    expect(rows).toHaveLength(2);
    expect(rows[1][0]).toBe(`${tag}-WO`);
    expect(rows[1][5]).toBe("New");
    expect(rows[1][6]).toBe("High");
    expect(rows[1][11]).toBe("Yes");
    const none = await sheet(await workOrdersExcel.export(db, { search: tag, status: "COMPLETED", sortBy: "createdAt", sortDir: "desc" }), "Work orders");
    expect(none).toHaveLength(1);
  });
});

describe("estimates", () => {
  it("exports the totals and honours the status filter", async () => {
    const rows = await sheet(await estimatesExcel.export(db, { search: tag, status: "all" }), "Estimates");
    expect(rows).toHaveLength(2);
    expect(rows[1][0]).toBe(`${tag}-EST`);
    expect(rows[1][4]).toBe("Sent");
    expect(Number(rows[1][9])).toBe(116);
    expect(await sheet(await estimatesExcel.export(db, { search: tag, status: "APPROVED" }), "Estimates")).toHaveLength(1);
  });
});

describe("invoices", () => {
  it("shows an unpaid invoice past its due date as Overdue, with the balance", async () => {
    const rows = await sheet(await invoicesExcel.export(db, { search: tag, status: "all" }), "Invoices");
    expect(rows).toHaveLength(2);
    expect(rows[1][3]).toBe("Overdue");
    expect(Number(rows[1][10])).toBe(40);
    expect(Number(rows[1][11])).toBe(76);
    // The overdue filter matches it; the plain "Issued" filter does not.
    expect(await sheet(await invoicesExcel.export(db, { search: tag, status: "OVERDUE" }), "Invoices")).toHaveLength(2);
    expect(await sheet(await invoicesExcel.export(db, { search: tag, status: "SENT" }), "Invoices")).toHaveLength(1);
  });
});

describe("maintenance plans", () => {
  it("exports the plans", async () => {
    const rows = await sheet(await maintenanceExcel.export(db), "Maintenance plans");
    expect(rows[0].slice(0, 2)).toEqual(["Title", "Customer"]);
    const mine = rows.find((r) => r[0] === `${tag} plan`);
    expect(mine?.[4]).toBe("Monthly");
    expect(mine?.[8]).toBe("2027-01-01");
  });
});
