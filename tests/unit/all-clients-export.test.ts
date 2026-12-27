import { describe, expect, it } from "vitest";
import { PickClientError, rewriteOperation, type DbContext } from "@/lib/ds/db-scope";
import { fleetLabel, tickOf } from "@/lib/ds/client-access";
import { fleetsByType, fleetTypeOf } from "@/lib/ds/fleet-types";
import { can, canWrite, canWriteDevices, canWriteRecords, type Access } from "@/lib/ds/permissions";
import { menuFor, MODULES } from "@/lib/modules";
import { exportFor, PAGE_EXPORTS } from "@/lib/page-export";
import { apart } from "@/modules/ds/fleet/all-clients";

const all: DbContext = { kind: "tenant", companyId: "co", customerId: "all", customerIds: ["a", "b"], userId: "u", fleets: null };

describe("all clients: reads cover every client, writes need one", () => {
  it("reads the clients of the list only, inside the company", () => {
    const r = rewriteOperation("Vehicle", "findMany", { where: { customerId: "other" } }, all);
    expect(r.args.where).toMatchObject({ companyId: "co", customerId: { in: ["a", "b"] } });
    expect(rewriteOperation("Customer", "findMany", {}, all).args.where).toMatchObject({ id: { in: ["a", "b"] } });
  });

  it("reads no client's settings", () => {
    expect(rewriteOperation("CustomerSetting", "findFirst", {}, all).args.where).toMatchObject({ customerId: { in: [] } });
  });

  it.each(["create", "update", "updateMany", "delete", "deleteMany", "upsert"])("refuses %s", (op) => {
    const args = { where: { id: "1" }, data: { plate: "X" }, create: { plate: "X" }, update: {} };
    expect(() => rewriteOperation("Vehicle", op, args, all)).toThrow(PickClientError);
  });

  it("turns the write rights off and keeps export", () => {
    const admin: Access = { role: "MASTER_ADMIN", perms: ["create", "export", "pics", "inventory"], hiddenPages: [], hiddenFields: [], readOnly: true };
    expect([canWrite(admin), canWriteRecords(admin), canWriteDevices(admin), can(admin, "pics")]).toEqual([false, false, false, false]);
    expect(can(admin, "export")).toBe(true);
    expect(canWriteRecords({ ...admin, readOnly: false })).toBe(true);
  });
});

describe("the same plate in two clients stays two vehicles", () => {
  const row = (customerId: string, code: string) => ({ customerId, code });
  const out = apart(
    {
      vehicles: [row("a", "ABC1"), row("b", "ABC1"), row("a", "ONE")],
      records: [
        { ...row("a", "R1"), vid: "ABC1" },
        { ...row("b", "R2"), vid: "ONE" },
      ],
      tickets: [{ ...row("b", "T1"), vid: "ABC1", parent: null }],
      devices: [
        { customerId: "b", vid: "ABC1" },
        { customerId: "a", vid: null },
      ],
    },
    (id) => `k${id}`,
  );
  it("marks only the shared code, and everything that points to it", () => {
    expect(out.vehicles.map((v) => v.code)).toEqual(["ABC1~ka", "ABC1~kb", "ONE"]);
    expect(out.records.map((r) => [r.code, r.vid])).toEqual([["R1", "ABC1~ka"], ["R2", "ONE"]]);
    expect(out.tickets[0].vid).toBe("ABC1~kb");
    expect(out.devices.map((d) => d.vid)).toEqual(["ABC1~kb", null]);
  });
});

describe("the fleet box on all clients", () => {
  const clients = [
    { id: "1", key: "ul", name: "Unilever" },
    { id: "2", key: "mg", name: "Magnum" },
  ];
  it("keeps the same fleet name of two clients apart, and stores a tick the way one client does", () => {
    const open = { id: "all", name: "All clients", ids: ["1", "2"] };
    expect(clients.map((c) => tickOf(open, clients, fleetLabel(c, "Primary")))).toEqual(["ul:Primary", "mg:Primary"]);
    expect(tickOf(clients[1], clients, "Primary")).toBe("mg:Primary");
  });

  it.each([
    ["ul", "P BSL LH", "Primary"],
    ["ul", "P_NLC", "Primary"],
    ["ul", "Emirates ESCS", "Primary"],
    ["ul", "TSD Primary", "Primary"],
    ["ul", "S BSL KHI", "Secondary"],
    ["ul", "MS Sherry ISB", "Secondary"],
    ["ul", "PC HO", "Pool Car"],
    ["ul", "PC UPFL", "UPFL"],
    ["ul", "KKC", "Other"],
    ["ul", "Pakistan Oxygen", "Other"],
    ["mg", "Walls-Pool", "Pool Car"],
    ["mg", "CSC KHI", "Secondary"],
    ["mg", "Nestle Demo", "Other"],
    ["ne", "SKPShiftvans", "Shift Vans"],
    ["ne", "ISB WaterDC", "Water DC"],
    ["poc", "POC", "POC"],
  ])("%s: %s is %s", (client, fleet, type) => expect(fleetTypeOf(client, fleet)).toBe(type));

  it("lists the types in a fixed order, and a fleet named like its type only once", () => {
    const types = fleetsByType("ul", ["S BSL KHI", "Primary", "P NLC"], (f) => f);
    expect(types.map((t) => [t.label, t.fleets.map((f) => f.label)])).toEqual([["Primary", ["P NLC"]], ["Secondary", ["S BSL KHI"]]]);
  });
});

describe("Excel download of a page", () => {
  const tabs = MODULES.flatMap((m) => m.pages.flatMap((p) => p.tabs));
  const full = menuFor({
    fsm: tabs.flatMap((t) => ("fsm" in t.gate ? [t.gate.fsm] : [])),
    ds: tabs.flatMap((t) => ("ds" in t.gate ? [{ key: t.gate.ds, href: t.href, label: t.label }] : [])),
    visits: true,
  });
  const fleetOnly = menuFor({ fsm: [], ds: [{ key: "fleet", href: "/ds/fleet", label: "Fleet" }], visits: false });

  it("follows the Export data right", () => {
    expect(exportFor({ role: "ADMIN" }, { canExport: true }, full, "/ds/fleet")).toBeTruthy();
    expect(exportFor({ role: "ADMIN" }, { canExport: false }, full, "/ds/fleet")).toBeNull();
  });
  it("covers only pages in the person's own menu", () => {
    expect(exportFor({ role: "VIEWER" }, { canExport: true }, fleetOnly, "/ds/fleet")).toBeTruthy();
    expect(exportFor({ role: "VIEWER" }, { canExport: true }, fleetOnly, "/tower/safety")).toBeNull();
    expect(exportFor({ role: "ADMIN" }, { canExport: true }, full, "/ds/fleet/X1")).toBeNull();
    expect(exportFor({ role: "ADMIN" }, { canExport: true }, full, "constructor")).toBeNull();
  });
  it("without DriveSense access is for the office only", () => {
    expect(exportFor({ role: "DISPATCHER" }, null, full, "/nd/entries")).toBeTruthy();
    expect(exportFor({ role: "GATE_STAFF" }, null, full, "/nd/entries")).toBeNull();
    expect(exportFor({ role: "TECHNICIAN" }, null, full, "/live-map")).toBeNull();
  });
  it("names every page once", () => {
    expect(Object.keys(PAGE_EXPORTS).length).toBeGreaterThan(20);
  });
});