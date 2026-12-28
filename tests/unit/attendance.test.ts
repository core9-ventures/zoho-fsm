import { describe, expect, it } from "vitest";
import { checkFence, endedAway, hoursText, isOff, placeSchema, ruleSchema, startSchema } from "@/modules/attendance/attendance.schema";

const site = { lat: 31.5204, lng: 74.3587, radius: 200 };
/** About `m` metres north of the site. */
const north = (m: number, accuracy = 10) => ({ lat: site.lat + m / 111_195, lng: site.lng, accuracy });
const at = (fix: { lat: number; lng: number; accuracy: number } | null, over: object = {}) => checkFence({ site, fix, off: false, name: "Office", job: false, ...over });

describe("the location check", () => {
  it("lets a technician start inside the place, with a little room for the phone's own error", () => {
    expect(at(north(150))).toEqual({ fence: "INSIDE" });
    expect(at(north(240, 60))).toEqual({ fence: "INSIDE" });
    // A bad position never buys more than 100 metres.
    expect(at(north(400, 450))).toHaveProperty("refuse");
  });

  it("refuses outside, without a location, and with a position that says nothing", () => {
    expect(at(north(1500))).toEqual({ refuse: expect.stringContaining("1.5 km from Office") });
    expect(at(null)).toEqual({ refuse: expect.stringContaining("Turn on your location") });
    expect(at(north(10, 3000))).toEqual({ refuse: expect.stringContaining("not sure where you are") });
  });

  it("asks nothing when it is off, when the job has no pin, and when no place is assigned", () => {
    expect(at(null, { off: true })).toEqual({ fence: "OFF" });
    expect(at(null, { site: null, job: true })).toEqual({ fence: "NO_PIN" });
    expect(at(null, { site: null })).toEqual({ fence: "OPEN" });
  });

  it("is off until and including the last day", () => {
    const rule = { fenceOff: true, offUntil: new Date("2026-12-31T00:00:00Z") };
    expect(isOff(rule, "2026-12-31")).toBe(true);
    expect(isOff(rule, "2027-01-01")).toBe(false);
    expect(isOff({ fenceOff: true, offUntil: null }, "2030-01-01")).toBe(true);
    expect(isOff(null, "2026-12-31")).toBe(false);
  });

  it("marks an end away from the place", () => {
    expect(endedAway({ endDistanceM: 900, radiusM: 200, endAccuracy: 20 })).toBe(true);
    expect(endedAway({ endDistanceM: 210, radiusM: 200, endAccuracy: 20 })).toBe(false);
    expect(endedAway({ endDistanceM: null, radiusM: null, endAccuracy: null })).toBe(false);
  });
});

describe("what the forms accept", () => {
  it("wants a reason to switch the check off, a pin for a place, and one place at a time", () => {
    expect(ruleSchema.safeParse({ technicianId: "t", off: true, until: "", reason: "" }).success).toBe(false);
    expect(ruleSchema.safeParse({ technicianId: "t", off: false, until: "", reason: "" }).success).toBe(true);
    expect(placeSchema.safeParse({ name: "Office", radiusM: 200, technicianIds: [] }).success).toBe(false);
    expect(startSchema.safeParse({ placeId: "a", workOrderId: "b", fix: null }).success).toBe(false);
  });

  it("writes hours in words", () => expect(hoursText(485)).toBe("8 h 05 min"));
});
