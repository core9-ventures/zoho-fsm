import { describe, expect, it } from "vitest";
import { holdReasonWith, statusAfterTechnician } from "@/modules/installations/installations.schema";
import { extraAfter, fleetMoved, movedFrom, movedTo, moveSchema } from "@/modules/ds/moves/moves.rules";
import { faultsOf, inHealthTab } from "@/modules/tower/tower.rules";

describe("a record put on hold", () => {
  it("waits for approval only when the office put it on hold", () => {
    expect(statusAfterTechnician("Office")).toBe("IN_APPROVAL");
    expect(statusAfterTechnician(null)).toBe("COMPLETED");
  });
  it("keeps what the office asked, with the newest answer of the technician", () => {
    const once = holdReasonWith("Photo missing", "Vehicle left");
    expect(once).toContain("Photo missing");
    const twice = holdReasonWith(once, "No light");
    expect(twice).toContain("Photo missing");
    expect(twice).toContain("No light");
    expect(twice).not.toContain("Vehicle left");
  });
});

describe("moving vehicles", () => {
  it("remembers the client a vehicle left, and forgets it when it comes back", () => {
    const moved = extraAfter({ note: 1 }, { from: "poc", to: "mg", fleetChanged: true });
    expect(movedFrom(moved)).toEqual(["poc"]);
    expect(fleetMoved(moved)).toBe(true);
    expect(moved.note).toBe(1);
    expect(extraAfter(moved, { from: "mg", to: "poc", fleetChanged: true, undo: true })).toEqual({ note: 1 });
    expect(movedFrom(extraAfter(moved, { from: "mg", to: "al", fleetChanged: false }))).toEqual(["poc", "mg"]);
  });
  it("sends an imported row to the client the vehicle was moved to", () => {
    const at = movedTo([
      { code: "ABC123", plate: "ABC-123", client: "mg", extra: { movedFrom: ["poc"] } },
      { code: "XYZ9", plate: "XYZ-9", client: "poc", extra: null },
    ]);
    expect(at("poc", "abc 123")).toBe("mg");
    expect(at("ul", "ABC-123")).toBeNull();
    expect(at("poc", "XYZ-9")).toBeNull();
  });
  it("needs at least one vehicle", () => {
    expect(moveSchema.safeParse({ ids: [], toClientId: "x" }).success).toBe(false);
  });
});

describe("device faults", () => {
  it("counts a fault only from its limit on, the worst first", () => {
    const faults = faultsOf([
      { type: "memoryFailure", count: 4 },
      { type: "videoSignalLoss", count: 20 },
      { type: "gnssFailureAlarm", count: 3 },
      { type: "makeCalls", count: 99 },
    ]);
    expect(faults.map((f) => f.type)).toEqual(["gnssFailureAlarm", "videoSignalLoss"]);
    expect(inHealthTab({ state: "WORKING", blocked: 0, faults }, "fault")).toBe(true);
    expect(inHealthTab({ state: "WORKING", blocked: 0 }, "fault")).toBe(false);
  });
});