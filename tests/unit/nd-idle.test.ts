import { describe, expect, it } from "vitest";
import { idleOf, needsDecision } from "@/modules/nd/nd.idle";

const now = new Date("2026-12-29T10:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
const limits = { installedDays: 30, redoDays: 10, removalDays: 30 };
const row = (o: Partial<Parameters<typeof idleOf>[0]>) => ({ installedOn: ago(200), lastTripAt: null, tripsFrom: ago(90), tripsTo: now, ...o });
const state = (o: Partial<Parameters<typeof idleOf>[0]>) => idleOf(row(o), limits, now).state;

describe("installed long ago, no trips", () => {
  it("starts on day 11, and is long from day 31", () => {
    expect([10, 11, 30, 31].map((d) => state({ lastTripAt: ago(d) }))).toEqual(["USED", "CHECK", "CHECK", "LONG"]);
  });
  it("leaves a new installation alone", () => {
    expect([30, 31].map((d) => state({ installedOn: ago(d) }))).toEqual(["NEW", "LONG"]);
  });
  it("says nothing before the trips are read", () => {
    expect(state({ tripsFrom: null, tripsTo: null })).toBe("UNKNOWN");
  });
  it("counts up to the last reading, not to today", () => {
    expect(state({ lastTripAt: ago(25), tripsTo: ago(20) })).toBe("USED");
  });
  it("says 'more than' only when no trip was found in the whole period", () => {
    expect(idleOf(row({}), limits, now)).toMatchObject({ idle: 90, atLeast: true });
    expect(idleOf(row({ installedOn: ago(40) }), limits, now)).toMatchObject({ idle: 40, atLeast: false });
  });
  it("asks again when 'leave for now' is over", () => {
    expect([needsDecision({ decision: null, quietUntil: null }, now), needsDecision({ decision: "LEAVE", quietUntil: ago(-1) }, now), needsDecision({ decision: "LEAVE", quietUntil: ago(1) }, now), needsDecision({ decision: "PERMANENT", quietUntil: null }, now)]).toEqual([true, false, true, false]);
  });
});