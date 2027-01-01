/** The Excel route of Vehicle health and Driver shifts as a signed-in person, in its own temporary company. */
import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ user: null as unknown, ds: null as unknown }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), requireUser: async () => who.user }));
vi.mock("@/lib/ds/auth", async (original) => ({ ...(await original<object>()), getCurrentUser: async () => who.ds }));
const { GET } = await import("@/app/api/v1/tower/export/route");

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
let companyId: string;
let clients: { id: string; key: string; name: string; shortName: null }[];
const person = (over: object = {}) => ({ id: "u", role: "ADMIN", companyId, fullName: "Tester", customRoleId: null, permissions: [], ...over });
const ds = (client: number, over: object = {}) => ({ role: "MASTER_ADMIN", perms: ["export"], hiddenPages: [], hiddenFields: [], viewFleets: [], clients, client: clients[client], ...over });
const ask = (q: string) => GET(new NextRequest(`http://localhost/api/v1/tower/export?${q}`), { params: Promise.resolve({}) });
const book = async (q: string) => {
  const res = await ask(q);
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  return { file: res.headers.get("content-disposition"), plates: Object.fromEntries(wb.worksheets.slice(1).map((w) => [w.name, (w.getColumn(1).values as string[]).slice(2)])) };
};

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Export ${Date.now()}` } })).id;
  clients = [];
  for (const [name, key, plates] of [["Alpha", "ul", ["AL-1", "AL-2"]], ["Beta", "mg", ["BE-1"]], ["Empty", "ne", []]] as const) {
    const c = await owner.customer.create({ data: { companyId, name, legacyId: key } });
    clients.push({ id: c.id, key, name, shortName: null });
    for (const plate of plates)
      await owner.vehicle.create({ data: { companyId, customerId: c.id, code: plate, plate, fleet: plate === "AL-2" ? "S BSL KHI" : "Primary", inRegister: true } });
  }
});
afterAll(async () => {
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("GET /api/v1/tower/export", () => {
  it("gives the client and fleets picked at the top", async () => {
    who.user = person();
    who.ds = ds(0);
    const all = await book("report=health");
    expect(all.file).toContain("vehicle-health-alpha-");
    expect(all.plates["All vehicles"]).toEqual(["AL-1", "AL-2"]);
    who.ds = ds(0, { viewFleets: ["Secondary"] });
    expect((await book("report=health")).plates["All vehicles"]).toEqual(["AL-2"]);
  });

  it("gives every client on its own sheet, and leaves out a client without vehicles", async () => {
    who.ds = ds(1, { viewFleets: ["Secondary"] });
    const { file, plates } = await book("report=health&all=1");
    expect(file).toContain("vehicle-health-all-clients-");
    expect(plates).toEqual({ Alpha: ["AL-1", "AL-2"], Beta: ["BE-1"] });
  });

  it("gives only the clients this person may open", async () => {
    who.ds = ds(1, { clients: [clients[1]] });
    expect(JSON.stringify((await book("report=health&all=1")).plates)).not.toContain("AL-");
  });

  it("gives the Primary vehicles for the driver shifts", async () => {
    who.ds = ds(0);
    expect((await book("report=shifts&days=7")).plates).toEqual({ Vehicles: ["AL-1"], Drives: [] });
    expect((await book("report=shifts&days=7&all=1")).plates).toMatchObject({ "Alpha vehicles": ["AL-1"], "Beta vehicles": ["BE-1"] });
  });

  it("refuses without the Export data right, and for a technician", async () => {
    who.ds = ds(0, { perms: [] });
    expect((await ask("report=health")).status).toBe(403);
    who.user = person({ role: "TECHNICIAN" });
    who.ds = ds(0);
    expect((await ask("report=health")).status).toBe(403);
  });
});