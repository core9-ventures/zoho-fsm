import { describe, expect, it } from "vitest";
import { fleetChanges, hetuToExportRows } from "@/modules/ds/integrations/hetu-rows";
import { assertReadOnly, hetuEveryMinutes, hetuSettings } from "@/modules/ds/integrations/hetu-sql";

describe("Hetu link", () => {
  it("is off until server, login, password and database are all set", () => {
    expect(hetuSettings({})).toBeNull();
    expect(
      hetuSettings({ HETU_SQL_SERVER: "10.0.0.1,14330", HETU_SQL_USER: "ro", HETU_SQL_DATABASE: "db" }),
    ).toBeNull();
  });

  it("reads the port from the SQL Server style 'host,port'", () => {
    const s = hetuSettings({
      HETU_SQL_SERVER: " 10.0.0.1 , 14330 ",
      HETU_SQL_USER: "ro",
      HETU_SQL_PASSWORD: "x",
      HETU_SQL_DATABASE: "db",
    });
    expect(s).toMatchObject({ server: "10.0.0.1", port: 14330, database: "db" });
    expect(
      hetuSettings({ HETU_SQL_SERVER: "h", HETU_SQL_USER: "u", HETU_SQL_PASSWORD: "p", HETU_SQL_DATABASE: "d" })?.port,
    ).toBe(1433);
  });

  it("syncs at most every 5 minutes, every 15 by default", () => {
    expect(hetuEveryMinutes({})).toBe(15);
    expect(hetuEveryMinutes({ HETU_SYNC_MINUTES: "1" })).toBe(5);
  });

  it("allows only reads, never a write to Hetu", () => {
    expect(() => assertReadOnly("SELECT LicenseNum FROM dbo.VehicleList")).not.toThrow();
    expect(() => assertReadOnly("WITH x AS (SELECT 1 a) SELECT a FROM x")).not.toThrow();
    for (const q of [
      "UPDATE dbo.VehicleList SET Status = 0",
      "DELETE FROM dbo.VehicleList",
      "SELECT 1; DROP TABLE dbo.VehicleList",
      "EXEC sp_who",
      "SELECT * INTO x FROM y; INSERT INTO x VALUES (1)",
    ])
      expect(() => assertReadOnly(q), q).toThrow(/only SELECT/);
  });
});

describe("Hetu vehicle list → Vehicle Information rows", () => {
  it("takes plate, group, device, SIM and install day, trimmed", () => {
    expect(
      hetuToExportRows([
        {
          LicenseNum: " ABC-123 ",
          MotorcadeName: "P_NLC",
          CompanyName: "P_NLC",
          DeviceNum: "671234567890 ",
          SimNum: null,
          InstallDateTime: new Date("2026-12-18T14:33:29Z"),
        },
      ]),
    ).toEqual([{ plate: "ABC-123", group: "P_NLC", device: "671234567890", sim: "", installedOn: "2026-12-18" }]);
  });

  it("falls back to the company when the fleet group is empty, and skips rows without a plate", () => {
    const rows = hetuToExportRows([
      { LicenseNum: "A1", MotorcadeName: "", CompanyName: "KKC", DeviceNum: "1", SimNum: "", InstallDateTime: null },
      { LicenseNum: "  ", MotorcadeName: "KKC", CompanyName: "KKC", DeviceNum: "2", SimNum: "", InstallDateTime: null },
    ]);
    expect(rows).toEqual([{ plate: "A1", group: "KKC", device: "1", sim: "", installedOn: "" }]);
  });

  it("keeps a text install date only when it is a real day", () => {
    const at = (v: string) =>
      hetuToExportRows([
        { LicenseNum: "A", MotorcadeName: "S_X", CompanyName: "", DeviceNum: "", SimNum: "", InstallDateTime: v },
      ])[0].installedOn;
    expect(at("2026-12-01 10:00:00")).toBe("2026-12-01");
    expect(at("not a date")).toBe("");
  });

  it("writes only when the plan changes something", () => {
    const none = {
      customerId: "ul",
      inFile: 400,
      added: 0,
      madeActive: 0,
      devicesAdded: 0,
      devicesTakenOut: [],
      serialsFilledIn: 0,
      sameDeviceOtherPlate: [],
      activeButNotInFile: ["X1"],
      removedThere: [],
      deviceMovedAway: [],
      keptArchived: [],
    };
    expect(fleetChanges(none)).toBe(0);
    expect(fleetChanges({ ...none, added: 1 })).toBe(1);
    expect(fleetChanges({ ...none, devicesTakenOut: ["D on V"] })).toBe(1);
    expect(fleetChanges({ ...none, deviceMovedAway: ["A: D is on B"] })).toBe(1);
  });
});
