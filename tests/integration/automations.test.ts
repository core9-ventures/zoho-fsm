/**
 * What runs by itself: the background worker loads, and the Job Tracker pull, the Zoho Desk sync and the Ask assistant
 * do their work against stand-in servers (nothing outside is called). A vehicle that was moved to another client keeps
 * its visits and tickets there. Runs against the seeded dev database (Demo company) and removes what it creates.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { prismaBase } from "@/lib/db";
import { createDb, tenantContext } from "@/lib/ds/db";
import { ask } from "@/modules/ds/copilot";
import { pullJobTracker } from "@/modules/ds/integrations/integrations.service";
import { addCompany } from "@/modules/ds/integrations/jobtracker";
import { syncZoho } from "@/modules/ds/integrations/zoho";
import { movesService } from "@/modules/ds/moves";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const n = String(Date.now() % 9000).padStart(4, "1");
const STAYS = `ZQ-${n}`;
const MOVES = `ZX-${n}`;
const id = (plate: string) => plate.replace("-", "");
const FIRM = `Test firm ${stamp}`;

let user: CurrentUser;
let a: ClientRef;
let b: ClientRef;
const dbOf = (c: ClientRef) => createDb(tenantContext(c, null, null));
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const visits = async (c: ClientRef) =>
  (await owner.serviceRecord.findMany({ where: { customerId: c.id }, orderBy: [{ date: "asc" }, { plate: "asc" }] })).map((r) => `${r.plate} ${r.date?.toISOString().slice(0, 10)}`);
const tickets = async (c: ClientRef) =>
  (await owner.ticket.findMany({ where: { customerId: c.id }, orderBy: [{ date: "asc" }, { plate: "asc" }] })).map((t) => `${t.plate} ${t.status}`);

async function exportFile(rows: [string, string][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Export");
  ws.addRow(["Vehicle No.", "Device ID", "Company Name", "Date", "Service Type"]);
  for (const [plate, date] of rows) ws.addRow([plate, `D${plate}`, FIRM, date, "Servicing"]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
async function pull(rows: [string, string][]) {
  const file = await exportFile(rows);
  vi.stubEnv("JOBTRACKER_EXPORT_URL", "http://jobtracker.test/export.xlsx");
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array(file)));
  await pullJobTracker();
}

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const companyId = admin.companyId!;
  const client = async (key: string): Promise<ClientRef> => {
    const c = await owner.customer.create({ data: { companyId, name: `Auto ${key} ${stamp}`, legacyId: `${key}${stamp}` } });
    return { id: c.id, key: c.legacyId!, companyId, name: c.name, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" };
  };
  a = await client("ja");
  b = await client("jb");
  user = {
    id: admin.id, email: admin.email, fullName: admin.fullName, role: "SUPER_ADMIN", perms: [], hiddenPages: [], hiddenFields: [], hiddenWidgets: [],
    client: a, clients: [a, b], fleets: null, viewFleets: [], transporters: [], core9: true, fsm: { id: admin.id, companyId, role: "ADMIN", customRoleId: null },
  } as unknown as CurrentUser;
  for (const plate of [STAYS, MOVES])
    await owner.vehicle.create({ data: { companyId, customerId: a.id, code: id(plate), plate, fleet: "Test", status: "Active", inRegister: true } });
  await addCompany(dbOf(a), a, FIRM);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  const where = { customerId: { in: [a.id, b.id] } };
  await owner.auditLog.deleteMany({ where });
  await owner.customerSetting.deleteMany({ where });
  await owner.serviceRecord.deleteMany({ where });
  await owner.ticket.deleteMany({ where });
  await owner.vehicle.deleteMany({ where });
  await owner.customer.deleteMany({ where: { id: where.customerId } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("background worker", () => {
  // One import of page or sign-in code stops the whole worker, and with it every automation.
  it("loads everything it runs outside Next.js", () => {
    const own = [...readFileSync("src/worker/index.ts", "utf8").matchAll(/from "(@\/[^"]+)"/g)].map((m) => m[1]);
    expect(own.length).toBeGreaterThan(4);
    const code = `(async () => { for (const m of ${JSON.stringify(own)}) await import(m); console.log("LOADED"); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });`;
    const r = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "--conditions=react-server", "-e", code], { encoding: "utf8" });
    expect(r.stdout, r.stderr).toContain("LOADED");
  }, 90_000);
});

describe("syncs", () => {
  const ticket = (no: string, plate: string, status: string) => ({
    ticketNumber: `${no}${stamp}`, subject: `Tampering ${plate} unilever`, status, createdTime: "2026-12-10T08:00:00.000Z", closedTime: status === "Closed" ? "2026-12-12T08:00:00.000Z" : null,
  });
  const zoho = async (list: unknown[]) => {
    for (const k of ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN", "ORG_ID"]) vi.stubEnv(`ZOHO_${k}`, `test-${stamp}`);
    vi.stubGlobal("fetch", async (url: string) => (String(url).includes("/oauth/") ? json({ access_token: "t", expires_in: 3600 }) : json({ data: list })));
    return syncZoho(dbOf(a), a);
  };

  it("Job Tracker: brings visits in once", async () => {
    const rows: [string, string][] = [[STAYS, "2026-12-01"], [MOVES, "2026-12-02"]];
    await pull(rows);
    await pull(rows);
    expect(await visits(a)).toEqual([`${STAYS} 2026-12-01`, `${MOVES} 2026-12-02`]);
  });

  it("Zoho Desk: adds a ticket once and closes it later", async () => {
    await zoho([ticket("1", STAYS, "Open"), ticket("2", MOVES, "Open")]);
    expect(await zoho([ticket("1", STAYS, "Closed"), ticket("2", MOVES, "Open")])).toMatchObject({ added: 0, updated: 1 });
    expect(await tickets(a)).toEqual([`${STAYS} Closed`, `${MOVES} Open`]);
  });

  it("follow a vehicle that was moved to another client", async () => {
    const car = await owner.vehicle.findFirstOrThrow({ where: { customerId: a.id, code: id(MOVES) } });
    await movesService.move(user, { ids: [car.id], toClientId: b.id, fleet: "", reason: "" }, true);
    await pull([[STAYS, "2026-12-01"], [MOVES, "2026-12-02"], [MOVES, "2026-12-20"]]);
    await zoho([ticket("2", MOVES, "Closed"), ticket("3", MOVES, "Open")]);
    expect(await visits(a)).toEqual([`${STAYS} 2026-12-01`]);
    expect(await visits(b)).toEqual([`${MOVES} 2026-12-02`, `${MOVES} 2026-12-20`]);
    expect(await tickets(a)).toEqual([`${STAYS} Closed`]);
    expect((await tickets(b)).sort()).toEqual([`${MOVES} Closed`, `${MOVES} Open`]);
    expect(await owner.vehicle.count({ where: { customerId: a.id } })).toBe(1);
  });
});

describe("Ask assistant", () => {
  it("looks the answer up in the portal, and tries the backup model when the first one is down", async () => {
    vi.stubEnv("LLM_BASE_URL", "http://main.test/v1");
    vi.stubEnv("LLM_MODEL", "main");
    vi.stubEnv("LLM_FALLBACKS", JSON.stringify([{ base: "http://backup.test/v1", model: "backup" }]));
    const facts: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      if (String(url).startsWith("http://main.test")) throw new Error("down");
      const last = JSON.parse(init.body).messages.at(-1);
      if (last.role !== "tool")
        return json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "find_vehicle", arguments: JSON.stringify({ query: STAYS }) } }] } }] });
      facts.push(last.content);
      return json({ choices: [{ message: { role: "assistant", content: "Found it." } }] });
    });
    expect(await ask(user, [{ role: "user", content: `Where is ${STAYS}?` }])).toBe("Found it.");
    expect(facts.join()).toContain(STAYS);
  });

  it("counts offline vehicles as Home does, for the open client only, and not for someone without the page", async () => {
    vi.stubEnv("LLM_BASE_URL", "http://main.test/v1");
    vi.stubEnv("LLM_MODEL", "main");
    const cars = await owner.vehicle.findMany({ where: { customerId: a.id }, orderBy: { plate: "asc" } });
    const other = await owner.vehicle.create({ data: { companyId: a.companyId, customerId: b.id, code: `OT${n}`, plate: `OT-${n}`, inRegister: true } });
    const now = new Date();
    const long = new Date(now.getTime() - 20 * 86_400_000);
    for (const [vehicleId, lastSeenAt] of [[cars[0].id, long], [other.id, long]] as const)
      await owner.towerVehicle.create({ data: { companyId: a.companyId, vehicleId, found: true, checkedAt: now, alertsReadAt: now, lastSeenAt } });
    let offered: string[] = [];
    let fact = "";
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const sent = JSON.parse(init.body);
      offered = sent.tools.map((x: { function: { name: string } }) => x.function.name);
      const last = sent.messages.at(-1);
      if (last.role === "tool") fact = last.content;
      return last.role === "tool" || !offered.includes("vehicle_health")
        ? json({ choices: [{ message: { role: "assistant", content: "ok" } }] })
        : json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "vehicle_health", arguments: '{"list":"offline"}' } }] } }] });
    });
    await ask(user, [{ role: "user", content: "How many vehicles are offline?" }]);
    const got = JSON.parse(fact);
    expect(got).toMatchObject({ vehiclesFollowed: cars.length, offline: 1, listed: 1, offlineByAge: { "10 to 30 days": 1 } });
    expect(got.vehicles.map((v: { vehicle: string }) => v.vehicle)).toEqual([cars[0].plate]);

    await ask({ ...user, fsm: { ...user.fsm, customRoleId: "limited", permissions: [] } } as CurrentUser, [{ role: "user", content: "How many vehicles are offline?" }]);
    expect(offered).toContain("fleet_overview");
    expect(offered).not.toContain("vehicle_health");
    expect(offered).not.toContain("safety_alerts");
    await owner.vehicle.delete({ where: { id: other.id } });
  });
});
