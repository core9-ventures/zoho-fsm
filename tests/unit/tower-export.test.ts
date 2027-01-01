import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildBook } from "@/lib/excel";
import { healthSheets, sheetNamer, shiftSheets, type ShiftRow, type TowerVehicleRow } from "@/modules/tower";

const at = (s: string) => new Date(`${s}:00+05:00`);
const vehicle = (plate: string, state: string, over: object = {}, tower: object = {}) =>
  ({
    plate, state, fleet: "P BSL LH", transporter: "BSL", blocked: 0, faults: [], cameras: [],
    tower: { deviceId: "0123", lastSeenAt: at("2026-12-01T09:00"), lastAlertAt: null, checkedAt: at("2026-12-31T10:00"), outReason: null, outUntil: null, ...tower },
    ...over,
  }) as unknown as TowerVehicleRow;
const open = async (sheets: Parameters<typeof buildBook>[0]) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildBook(sheets)) as unknown as ArrayBuffer);
  return wb;
};
const column = (wb: ExcelJS.Workbook, sheet: string, n = 1) => (wb.getWorksheet(sheet)!.getColumn(n).values as unknown[]).slice(2);
const row = (wb: ExcelJS.Workbook, label: string) => {
  const ws = wb.getWorksheet("Summary")!;
  for (let i = 1; i <= ws.rowCount; i++) if (ws.getRow(i).getCell(1).value === label) return (ws.getRow(i).values as unknown[]).slice(2);
};

const A = [
  vehicle("AAA-1", "OFFLINE"),
  vehicle("AAA-2", "WORKING", { blocked: 3, cameras: [{ view: "road", state: "MISALIGNED", reason: "Points at the sky" }], faults: [{ label: "GPS failed", count: 2 }] }),
  vehicle("AAA-3", "OUT", {}, { outReason: "Sold", outUntil: new Date("2027-02-01") }),
  vehicle("AAA-4", "OFFLINE", {}, { lastSeenAt: null }),
];

describe("vehicle health file", () => {
  it("one client: a summary, every vehicle and one sheet per problem", async () => {
    const wb = await open(healthSheets([{ name: "Unilever", fleets: ["Primary"], rows: A }]));
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Summary", "All vehicles", "Offline", "Not alerting", "Camera blocked", "Camera misaligned", "Device fault", "Not in DriveSense", "Not read yet", "Out of use",
    ]);
    expect([row(wb, "Fleets"), row(wb, "Vehicles"), row(wb, "Online (%)"), row(wb, "Offline"), row(wb, "Offline, never online")]).toEqual([["Primary"], [4], [33], [2], [1]]);
    expect(column(wb, "All vehicles")).toEqual(["AAA-1", "AAA-2", "AAA-3", "AAA-4"]);
    expect(column(wb, "Offline")).toEqual(["AAA-1", "AAA-4"]);
    const [, , state, , , device, seen, days, todo] = wb.getWorksheet("Offline")!.getRow(2).values as unknown[];
    expect([state, device, seen, days, todo]).toEqual(["Offline", "0123", "2026-12-01 09:00", 30, "Check if the device should come out"]);
    expect(wb.getWorksheet("Offline")!.getRow(3).getCell(6).value).toBe("Never online");
    expect(column(wb, "Camera misaligned", 11)).toEqual(["Road camera: Misaligned (Points at the sky)"]);
    expect([column(wb, "Out of use", 13), column(wb, "Out of use", 14)]).toEqual([["Sold"], ["2027-02-01"]]);
  });

  it("all clients: each client on its own sheet, never in one list", async () => {
    const wb = await open(healthSheets([
      { name: "Unilever", fleets: [], rows: A },
      { name: "Magnum", fleets: [], rows: [vehicle("MMM-1", "WORKING")] },
    ]));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Unilever", "Magnum"]);
    expect(column(wb, "Magnum")).toEqual(["MMM-1"]);
    expect(column(wb, "Unilever")).not.toContain("MMM-1");
    expect([row(wb, "Vehicles"), row(wb, "Online")]).toEqual([[4, 1], [1, 1]]);
  });
});

describe("driver shifts file", () => {
  const drive = (start: string, minutes: number, over: object = {}) => ({
    startAt: at(start), endAt: new Date(at(start).getTime() + minutes * 60_000), minutes, sure: minutes, most: minutes, rested: false, checkedAt: at(start),
    change: null, people: null, note: null, reviewedByName: null, ...over,
  });
  const shift = (plate: string, state: string, drives: object[]) =>
    ({
      plate, fleet: "P BSL LH", transporter: "BSL", tower: { shiftReadTo: at("2026-12-31T10:00") }, drives,
      shift: { state, seen: "ONE", driving: false, sure: 300, most: 300, total: 300 },
    }) as unknown as ShiftRow;

  it("has the vehicles and every drive, the newest first", async () => {
    const rows = [shift("AAA-1", "OVER", [drive("2026-12-30T08:00", 120), drive("2026-12-30T11:00", 180, { change: "SAME", sure: 300, most: 300 })]), shift("AAA-2", "NONE", [])];
    const wb = await open(shiftSheets([{ name: "Unilever", fleets: [], rows }], "Last 24 hours"));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Vehicles", "Drives"]);
    expect([row(wb, "Period"), row(wb, "Over 4 hours"), row(wb, "Drives")]).toEqual([["Last 24 hours"], [1], [2]]);
    expect(column(wb, "Vehicles", 5)).toEqual([5, 5]);
    expect(column(wb, "Drives", 3)).toEqual(["2026-12-30 11:00", "2026-12-30 08:00"]);
    expect([column(wb, "Drives", 6), column(wb, "Drives", 9)]).toEqual([["Same driver as before", "Nothing before it to compare with"], ["Yes", "No"]]);
  });

  it("keeps the clients apart", async () => {
    const wb = await open(shiftSheets(["Unilever", "Magnum"].map((name) => ({ name, fleets: [], rows: [shift(`${name}-1`, "OK", [])] })), "Last 7 days"));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Unilever vehicles", "Unilever drives", "Magnum vehicles", "Magnum drives"]);
    expect(column(wb, "Magnum vehicles")).toEqual(["Magnum-1"]);
  });
});

it("makes sheet names that Excel accepts", () => {
  const name = sheetNamer();
  const names = ["A/B: [C]?", "a b c", "", "x".repeat(40), "x".repeat(40)].map(name);
  expect(names).toEqual(["A B C", "a b c 2", "Sheet", "x".repeat(31), `${"x".repeat(29)} 2`]);
});