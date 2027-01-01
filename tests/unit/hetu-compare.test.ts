import { describe, expect, it } from "vitest";
import { createHetuClient } from "@/modules/nd/nd.hetu";
import { newestPerDevice, type ExportVehicle } from "@/modules/ds/importer/fleet-export";
import { compareWithHetu, markBound, type RegisterVehicle, type SeenDevice } from "@/modules/ds/integrations/hetu-compare";

const car = (client: string, plate: string, ...serials: string[]): RegisterVehicle => ({ client, code: plate.replace(/\W/g, ""), plate, fleet: null, installedOn: "", serials });
const dev = (serial: string, plate: string, lastAt: string | null = "2027-01-01 10:00:00", account = "ul"): SeenDevice => ({ serial, plate, company: "", lastAt, online: !!lastAt, account });

describe("the register against Hetu", () => {
  it("says for each vehicle whether Hetu has the same device on it", () => {
    const r = compareWithHetu(
      [car("ul", "AB-1", "0101"), car("ul", "AB-2", "102"), car("ul", "AB-3", "103"), car("ul", "AB-4", "104"), car("ul", "AB-5", "105"), car("ul", "AB-6")],
      [],
      [dev("101", "ab 1"), dev("102", "AB-9"), dev("999", "AB-3"), dev("104", "")],
    );
    expect(r.clients.ul).toMatchObject({ vehicles: 6, SAME: 1 });
    expect(Object.fromEntries(r.vehicles.map((v) => [v.plate, v.verdict]))).toEqual({ "AB-2": "OTHER_PLATE", "AB-3": "OTHER_DEVICE", "AB-4": "NO_PLATE", "AB-5": "NOT_IN_HETU", "AB-6": "NO_DEVICE" });
  });

  it("finds a device that the register has on the wrong one of two vehicles", () => {
    const r = compareWithHetu([car("mg", "JW-1", "1"), car("mg", "JV-1")], [], [dev("1", "JV-1")]);
    expect(r.vehicles.find((v) => v.plate === "JW-1")).toMatchObject({ verdict: "OTHER_PLATE", otherAt: ["mg"] });
    expect(r.vehicles.find((v) => v.plate === "JV-1")).toMatchObject({ verdict: "OTHER_DEVICE", onPlate: { serial: "1" } });
  });

  it("lists stock that is on a vehicle, and vehicles the register lacks, by the entry that was online last", () => {
    const r = compareWithHetu(
      [car("poc", "P-1", "7")],
      [{ client: "mg", serial: "7", stage: "Available", vid: null, owner: "Magnum" }, { client: "mg", serial: "8", stage: "Available", vid: null, owner: null }],
      [dev("7", "OLD-7", "2026-01-01 00:00:00", "mg"), dev("7", "P-1"), dev("8", "", null, "mg"), dev("9", "X-1")],
    );
    expect(r.vehicles).toEqual([]);
    expect(r.loose.map((d) => [d.serial, d.hetu.plate, d.registeredAt])).toEqual([["7", "P-1", ["poc"]]]);
    expect(r.missing.map((d) => d.plate)).toEqual(["X-1"]);
  });
});

describe("one device on two vehicles in DriveSense", () => {
  const row = (plate: string, lastAt: string): ExportVehicle => ({ account: "mg", plate, group: "POC", device: "724", sim: "", installedOn: "2026-12-01", lastAt });
  const left = (rows: ExportVehicle[]) => newestPerDevice(rows).filter((r) => r.movedTo).map((r) => r.plate);
  const rows = [row("QN-1", "2026-12-14 10:00:00"), row("TEMP-2", "2026-12-20 10:00:00")];

  it("is on the one Hetu has it on, even when the other was online later", () => {
    expect(left(markBound(rows, [dev("0724", "QN 1", null)]))).toEqual(["TEMP-2"]);
    expect(left(markBound([...rows].reverse(), [dev("724", "QN-1", null)]))).toEqual(["TEMP-2"]);
  });

  it("is on the one online last when Hetu gives no answer, or names neither", () => {
    expect(left(markBound(rows, []))).toEqual(["QN-1"]);
    expect(left(markBound(rows, [dev("724", "OTHER")]))).toEqual(["QN-1"]);
  });
});

describe("Hetu device list", () => {
  const client = (body: unknown) =>
    createHetuClient({ url: "http://hetu.test/vehicle-openapi/", token: { kind: "borrow", load: async () => "t" } }, (async () => new Response(JSON.stringify(body))) as typeof fetch);

  it("reads only the device, its vehicle and when it was online", async () => {
    const list = await client({ code: 200, data: [{ deviceNum: " 12 ", licenseNum: "A-1", companyName: "C", lastPositionTime: "2027-01-01 09:00:00", onlineStatus: 1, simNum: "03" }, { deviceNum: "" }] }).devices();
    expect(list).toEqual([{ serial: "12", plate: "A-1", company: "C", lastAt: "2027-01-01 09:00:00", online: true }]);
  });

  it("fails instead of giving an empty list when Hetu answers with an error", async () => {
    await expect(client({ code: 500, data: null }).devices()).rejects.toThrow(/error \(500\)/);
  });
});
