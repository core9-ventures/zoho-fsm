/** Online status and alerts from the ADMS databases, with made-up answers instead of the real databases. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HetuSettings } from "@/modules/ds/integrations/hetu-sql";

type Answer = Record<string, unknown>[] | Error;
const db: Record<string, { positions: Answer; alerts: Answer }> = {};
let keys = ["ul", "mg"];
vi.mock("@/modules/ds/integrations/hetu-sql", async (real) => ({
  ...(await real<typeof import("@/modules/ds/integrations/hetu-sql")>()),
  hetuAccounts: () => keys.map((key) => ({ key, name: key, settings: { database: key } as HetuSettings })),
  hetuRead: async (s: HetuSettings, query: string) => {
    const a = /VehicleAlarm/.test(query) ? db[s.database].alerts : db[s.database].positions;
    if (a instanceof Error) throw a;
    return a;
  },
}));
const hetuAlerts = vi.fn();
vi.mock("@/modules/ds/integrations/hetu-clients", () => ({ clientHetu: (key: string) => (key === "ul" ? { alerts: hetuAlerts } : null) }));
import { ADMS_POSITIONS_SQL, admsAlertsSql, hetuFirst, readAdmsHealth } from "@/modules/ds/integrations/adms-health";
import { assertReadOnly } from "@/modules/ds/integrations/hetu-sql";

const pos = (LicenseNum: string, LastAt: string | null) => ({ LicenseNum, DeviceNum: "D1", LastAt });
const alert = (LicenseNum: string) => ({ AlarmNo: "A1", LicenseNum, AlarmType: "smoke", At: "2026-12-30 10:00:00", Location: null });
const read = () => readAdmsHealth(["smoke", "smoke"], "2026-12-28 10:00:00");

beforeEach(() => {
  hetuAlerts.mockReset().mockResolvedValue([]);
  keys = ["ul", "mg"];
  db.ul = { positions: [pos("UL-1", "2026-12-30 13:00:00"), pos("UL-2", null), pos("BOTH-3", "2026-12-01 08:00:00")], alerts: [alert("UL 1")] };
  db.mg = { positions: [pos("BOTH 3", "2026-12-30 09:00:00")], alerts: [] };
});

describe("ADMS health", () => {
  it("only reads", () => {
    expect(() => assertReadOnly(ADMS_POSITIONS_SQL)).not.toThrow();
    expect(() => assertReadOnly(admsAlertsSql(3))).not.toThrow();
    expect(admsAlertsSql(3)).toContain("(@t0, @t1, @t2)");
  });

  it("reads Pakistan time, and the newest position of a vehicle in two accounts counts", async () => {
    const r = (await read())!;
    expect(r.readings.get("UL1")).toEqual({ state: "seen", at: new Date("2026-12-30T08:00:00Z"), deviceId: "D1" });
    expect(r.readings.get("UL2")).toEqual({ state: "never", deviceId: "D1" });
    expect(r.readings.get("BOTH3")).toMatchObject({ at: new Date("2026-12-30T04:00:00Z") });
    expect(r.alerts.get("UL1")).toHaveLength(1);
    expect(r.failed).toEqual([]);
  });

  it("names an account that does not answer or is empty, and goes on with the others", async () => {
    db.ul.positions = new Error("down");
    expect(await read()).toMatchObject({ failed: ["ul"] });
    db.ul.positions = [];
    const r = (await read())!;
    expect(r.failed).toEqual(["ul"]);
    expect([...r.readings.keys()]).toEqual(["BOTH3"]);
  });

  it("marks the vehicles whose alerts could not be read", async () => {
    db.ul.alerts = new Error("no such table");
    const r = (await read())!;
    expect(r.readings.get("UL1")).toMatchObject({ state: "seen" });
    expect([...r.alertsUnread].sort()).toEqual(["BOTH3", "UL1", "UL2"]);
  });

  it("adds the fresh alerts of the client's own Hetu, once each and never a hidden one", async () => {
    const h = (alarmNo: string) => ({ alarmNo, vehicleNo: "UL-1", alarmType: "smoke", at: "2026-12-30 12:00:00", location: null, files: 0 });
    db.ul.alerts = [alert("UL 1"), { ...alert("UL 1"), AlarmNo: "HIDDEN", Hidden: 1 }];
    hetuAlerts.mockResolvedValue([h("A1"), h("NEW"), h("HIDDEN")]);
    const r = (await read())!;
    expect(r.alerts.get("UL1")!.map((a) => a.alarmNo)).toEqual(["A1", "NEW"]);
    expect(hetuAlerts).toHaveBeenCalledWith(["UL-1", "UL-2", "BOTH-3"], ["smoke"], "2026-12-28 10:00:00", expect.any(String));
    hetuAlerts.mockRejectedValue(new Error("down"));
    expect((await read())!.alerts.get("UL1")).toHaveLength(1);
  });

  it("keeps an alert hidden that DriveSense's team hid, also when Hetu gives it", async () => {
    db.ul.alerts = [alert("UL-1"), { ...alert("UL-1"), AlarmNo: "A2", Hidden: 1 }];
    const r = (await read())!;
    expect(r.alerts.get("UL1")!.map((a) => a.alarmNo)).toEqual(["A1"]);
    const hetu = (alarmNo: string) => ({ alarmNo, vehicleNo: "UL-1", alarmType: "smoke", at: "2026-12-30 11:00:00", location: "Hetu" });
    const all = hetuFirst([hetu("A3"), hetu("A2"), hetu("A1")], r.alerts.get("UL1")!, r.hidden.get("UL1")!);
    // A1 is in both and counts once, as Hetu gives it.
    expect(all.map((a) => [a.alarmNo, a.location])).toEqual([["A3", "Hetu"], ["A1", "Hetu"]]);
    expect(hetuFirst([], r.alerts.get("UL1")!, r.hidden.get("UL1")!).map((a) => a.alarmNo)).toEqual(["A1"]);
    // Another client's database can use the same number: only this vehicle's alert is hidden.
    expect([...r.hidden.keys()]).toEqual(["UL1"]);
  });

  it("is off without an account", async () => {
    keys = [];
    expect(await read()).toBeNull();
  });
});
