import { describe, expect, it } from "vitest";
import { dayOrEmpty, fixedKey, ND_FIXED_DEFAULTS, ndFixedRuleSchema, offlineDays, parseFixedLines, stageFor, taskStep } from "@/modules/nd/nd.fixed";

const now = new Date("2026-12-25T12:00:00Z");
const ago = (days: number, minutes = 0) => new Date(now.getTime() - days * 86_400_000 - minutes * 60_000);
const listed = { installedOn: null, createdAt: ago(0) };

describe("permanent ND devices", () => {
  it("sends to redo after more than 10 days and to removal after more than 30", () => {
    const stage = (d: Date) => stageFor(offlineDays({ ...listed, lastSeenAt: d }, now), ND_FIXED_DEFAULTS);
    expect(stage(ago(0, 5))).toBe("OK");
    expect(stage(ago(10, 60))).toBe("OK");
    expect(stage(ago(11))).toBe("REDO");
    expect(stage(ago(30, 60))).toBe("REDO");
    expect(stage(ago(31))).toBe("REMOVAL");
  });

  it("counts a device that was never online from its installation, else from the day it was listed", () => {
    expect(offlineDays({ lastSeenAt: null, installedOn: ago(40), createdAt: ago(1) }, now)).toBe(40);
    expect(offlineDays({ lastSeenAt: null, installedOn: null, createdAt: ago(1) }, now)).toBe(1);
    expect(offlineDays({ ...listed, lastSeenAt: ago(-1) }, now)).toBe(0);
  });

  it("opens, moves and closes tasks", () => {
    expect(taskStep(null, "OK")).toEqual({});
    expect(taskStep(null, "REDO")).toEqual({ create: "REDO" });
    expect(taskStep(null, "REMOVAL")).toEqual({ create: "REMOVAL" });
    expect(taskStep({ kind: "REDO" }, "REDO")).toEqual({});
    expect(taskStep({ kind: "REDO" }, "REMOVAL")).toEqual({ close: "TO_REMOVAL", create: "REMOVAL" });
    expect(taskStep({ kind: "REMOVAL" }, "REDO")).toEqual({});
    expect(taskStep({ kind: "REDO" }, "OK")).toEqual({ close: "BACK_ONLINE" });
  });

  it("reads pasted lines and reports the ones it cannot use", () => {
    const { rows, skipped } = parseFixedLines("abc-123, D-1, 25/12/2026\n\n,D-2\nXYZ 9\n , \nAAA-1,D-3,soon");
    expect(rows).toEqual([
      { vehicleNo: "ABC-123", deviceId: "D-1", installedOn: "2026-12-25" },
      { vehicleNo: "", deviceId: "D-2", installedOn: "" },
      { vehicleNo: "XYZ 9", deviceId: "", installedOn: "" },
    ]);
    expect(skipped).toHaveLength(2);
    expect(fixedKey(rows[0])).toBe("ABC123");
    expect(fixedKey(rows[1])).toBe("D:D2");
    expect(dayOrEmpty("2026-02-31")).toBe("");
  });

  it("refuses a removal limit that is not above the redo limit", () => {
    expect(ndFixedRuleSchema.safeParse({ redoDays: 10, removalDays: 10 }).success).toBe(false);
    expect(ndFixedRuleSchema.safeParse({ redoDays: 10, removalDays: 11 }).success).toBe(true);
  });
});
