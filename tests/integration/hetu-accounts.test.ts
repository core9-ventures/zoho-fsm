/**
 * The scheduled ADMS sync over the three DriveSense accounts, with made-up vehicle lists instead of the real databases.
 * Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HetuVehicleRow } from "@/modules/ds/integrations/hetu-rows";
import type { HetuSettings } from "@/modules/ds/integrations/hetu-sql";

const lists: Record<string, HetuVehicleRow[] | Error> = {};
vi.mock("@/modules/ds/integrations/hetu-sql", async (real) => ({
  ...(await real<typeof import("@/modules/ds/integrations/hetu-sql")>()),
  hetuAccounts: () => ["ul", "mg", "ne"].map((key) => ({ key, name: key, settings: { database: key } as HetuSettings })),
  hetuRead: async (s: HetuSettings) => {
    const l = lists[s.database];
    if (l instanceof Error) throw l;
    return l;
  },
}));
import { syncHetu } from "@/modules/ds/integrations/hetu-sync";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
const ids: Record<string, string> = {};
const row = (plate: string, group: string, device: string, day: string): HetuVehicleRow => ({
  LicenseNum: plate, MotorcadeName: group, CompanyName: "", DeviceNum: device, SimNum: "", InstallDateTime: day,
});
const sync = () => syncHetu({ id: ids.ul, key: "ul", companyId });
const where = async (plate: string) => {
  const rows = await owner.vehicle.findMany({ where: { companyId, plate }, select: { status: true, archived: true, customer: { select: { legacyId: true } } } });
  return rows.map((v) => `${v.customer.legacyId}:${v.archived ? "removed" : v.status}`).sort();
};
const deviceAt = async (serial: string) => {
  const rows = await owner.device.findMany({ where: { companyId, deviceId: serial, stage: "Installed" }, select: { vid: true, customerId: true } });
  return rows.map((d) => `${Object.keys(ids).find((k) => ids[k] === d.customerId)}:${d.vid}`);
};

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Adms ${stamp}` } })).id;
  for (const key of ["ul", "mg", "ne", "poc"])
    ids[key] = (await owner.customer.create({ data: { companyId, name: key, legacyId: key } })).id;
});
beforeEach(() => {
  lists.ul = [row("UL-1", "P_NLC", "D1", "2026-01-01"), row("DEMO-1", "Some_Prospect", "D9", "2026-01-01"), row("MG-9", "TSD_Primary", "D10", "2026-01-01")];
  lists.mg = [
    row("MG-1", "TSD_Primary", "D2", "2026-01-01"),
    row("MG-2", "BSL_Sargodha", "D3", "2026-01-01"),
    row("PC-1", "POC", "D4", "2026-01-01"),
    row("OLD-1", "Removed_Devices", "D8", "2026-01-01"),
  ];
  lists.ne = [row("NE-1", "SKP_WaterDC", "D5", "2026-01-01")];
});
afterAll(async () => {
  await owner.deviceMove.deleteMany({ where: { companyId } });
  await owner.lifecycleEvent.deleteMany({ where: { companyId } });
  await owner.device.deleteMany({ where: { companyId } });
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customerSetting.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("ADMS sync over three accounts", () => {
  it("puts every vehicle at its own client, and nothing changes on the next run", async () => {
    const r = await sync();
    expect(r?.error).toBeUndefined();
    expect(r).toMatchObject({ changed: true, vehiclesRead: 8 });
    expect(await where("UL-1")).toEqual(["ul:Active"]);
    expect(await where("MG-1")).toEqual(["mg:Active"]);
    expect(await where("MG-9")).toEqual(["mg:Active"]);
    expect(await where("PC-1")).toEqual(["poc:Active"]);
    expect(await where("NE-1")).toEqual(["ne:Active"]);
    expect([...(await where("DEMO-1")), ...(await where("OLD-1"))]).toEqual([]);
    const fleets = await owner.vehicle.findMany({ where: { companyId, customerId: { in: [ids.mg, ids.ne] } }, select: { plate: true, fleet: true }, orderBy: { plate: "asc" } });
    expect(fleets).toEqual([{ plate: "MG-1", fleet: "Primary" }, { plate: "MG-2", fleet: "Secondary" }, { plate: "MG-9", fleet: "Primary" }, { plate: "NE-1", fleet: "Dedicated" }]);
    expect((await sync())?.changed).toBe(false);
  });

  it("puts a device that DriveSense lists on two vehicles on the one that was online last, and keeps the stock status right", async () => {
    const two = (a: string, b: string): HetuVehicleRow[] => [
      { ...row("MG-A", "TSD_Primary", "D20", "2026-01-16"), LastAt: a },
      { ...row("MG-B", "TSD_Primary", "D20", "2026-01-16"), LastAt: b },
    ];
    const mg = lists.mg as HetuVehicleRow[];
    lists.mg = [...mg, ...two("2026-02-01 08:00:00", "2026-01-20 08:00:00")];
    await sync();
    expect(await deviceAt("D20")).toEqual(["mg:MGA"]);
    lists.mg = [...mg, ...two("2026-05-21 17:10:00", "2026-12-23 16:00:00")];
    const preview = await syncHetu({ id: ids.ul, key: "ul", companyId }, true);
    expect(preview?.clients.find((c) => c.client === "mg")?.movedAway).toEqual(["MGA: D20 is on MG-B"]);
    expect(await deviceAt("D20")).toEqual(["mg:MGA"]);
    await sync();
    expect(await deviceAt("D20")).toEqual(["mg:MGB"]);
    expect([...(await where("MG-A")), ...(await where("MG-B"))]).toEqual(["mg:Permanently Uninstalled", "mg:Active"]);
    expect((await sync())?.changed).toBe(false);
    // Both still reporting, minutes apart: it stays where it is listed first, whatever the minute.
    lists.mg = [...mg, ...two("2027-01-01 10:00:00", "2027-01-01 10:05:00")];
    await sync();
    lists.mg = [...mg, ...two("2027-01-01 10:20:00", "2027-01-01 10:15:00")];
    expect((await sync())?.changed).toBe(false);
    const all = await owner.device.findMany({ where: { companyId }, select: { stage: true, status: true } });
    expect(all.every((d) => d.status === (d.stage === "Installed" ? "USED" : "FAULTY"))).toBe(true);
  });

  it("follows a POC vehicle that ADMS puts in its own fleet, once and without flapping", async () => {
    lists.mg = [row("MG-1", "TSD_Primary", "D2", "2026-01-01"), row("MG-2", "BSL_Sargodha", "D3", "2026-01-01"), row("PC-1", "BSL_Sargodha", "D4", "2026-02-01")];
    // The old entry is still in another account.
    (lists.ul as HetuVehicleRow[]).push(row("PC-1", "POC", "D4", "2026-01-01"));
    await sync();
    expect(await deviceAt("D4")).toEqual(["mg:PC1"]);
    expect(await where("PC-1")).toEqual(["mg:Active", "poc:Permanently Uninstalled"]);
    expect((await sync())?.changed).toBe(false);
  });

  it("leaves a vehicle removed in the portal removed", async () => {
    await owner.vehicle.updateMany({ where: { companyId, plate: "MG-2" }, data: { archived: true, archivedReason: "Sold" } });
    lists.mg = [...(lists.mg as HetuVehicleRow[]), row("MG-3", "BSL_Sargodha", "D6", "2026-02-01")];
    await sync();
    expect(await where("MG-2")).toEqual(["mg:removed"]);
    expect(await where("MG-3")).toEqual(["mg:Active"]);
  });

  it("goes on with the other accounts when one does not answer, and says which", async () => {
    lists.mg = new Error("no answer");
    lists.ne = [...(lists.ne as HetuVehicleRow[]), row("NE-2", "KBF_Shiftvans", "D7", "2026-02-01")];
    const r = await sync();
    expect(r?.error).toContain("mg: no answer");
    expect(await where("NE-2")).toEqual(["ne:Active"]);
    expect(await where("MG-1")).toEqual(["mg:Active"]);
  });
});
