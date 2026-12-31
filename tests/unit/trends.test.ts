import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { assertReadOnly } from "@/modules/ds/integrations/hetu-sql";
import { collect, type Member } from "@/modules/tower/trends.collect";
import { admsDaysSql, mergeDays, tally, type DayCount } from "@/modules/tower/trends.source";
import { dayText, findingsOf, kindOf, monthsOf, priorityList, repeatList, rewardList, toDay, trendsOf, type Cell } from "@/modules/tower/trends.rules";

const from = toDay("2026-01-01");
const to = toDay("2026-04-30");
const car = (id: string, group = "A", start = from, end = to) => ({ id, plate: id, group, from: start, to: end });
const every = (id: string, kind: Cell["kind"], n: number[]): Cell[] => n.map((x, i) => ({ id, month: `2026-0${i + 1}`, kind, n: x }));

describe("trend rules", () => {
  it("knows the alert types, also those without a fixed name", () => {
    expect(["makeCalls", "speedingAlarm", "tampered", "NightDriving", "Continuous Driving", "laneDeparture", "toString"].map(kindOf)).toEqual([
      "phone", "speed", "tampered", "night", "continuous", null, null,
    ]);
  });

  it("marks months that are not whole", () => {
    expect(monthsOf(toDay("2026-01-15"), toDay("2026-02-28")).map((m) => [m.key, m.whole])).toEqual([["2026-01", false], ["2026-02", true]]);
  });

  it("counts per vehicle in service, so more vehicles is not more risk", () => {
    const one = trendsOf([car("a")], every("a", "phone", [10, 10, 10, 10]), from, to);
    const two = trendsOf([car("a"), car("b")], [...every("a", "phone", [10, 10, 10, 10]), ...every("b", "phone", [10, 10, 10, 10])], from, to);
    expect(two.rate).toBeCloseTo(one.rate);
    expect(two.n).toBe(2 * one.n);
  });

  it("does not judge a new vehicle on one bad day", () => {
    const t = trendsOf([car("new", "A", to)], [{ id: "new", month: "2026-04", kind: "smoking", n: 1 }], from, to);
    expect(t.vehicles[0]).toMatchObject({ days: 14, band: "Compliant", trend: null });
  });

  it("keeps tampering out of the violation score", () => {
    const v = trendsOf([car("a")], every("a", "tampered", [50, 50, 50, 50]), from, to).vehicles[0];
    expect(v).toMatchObject({ n: 0, score: 0, band: "Compliant" });
    expect(v.tamperScore).toBeGreaterThan(50);
  });

  it("sees better and worse", () => {
    const t = trendsOf([car("up"), car("down")], [...every("up", "phone", [1, 1, 1, 30]), ...every("down", "phone", [30, 30, 30, 0])], from, to);
    expect(t.vehicles.map((v) => v.trend)).toEqual(["Worsening", "Improving"]);
  });

  it("puts vehicles in the right list", () => {
    const t = trendsOf(
      [car("bad"), car("old"), car("tamper"), car("clean")],
      [...every("bad", "belt", [30, 30, 30, 30]), ...every("old", "fatigue", [90, 90, 90, 90]), ...every("tamper", "tampered", [1])],
      from,
      to,
    );
    expect(priorityList(t.vehicles, new Map([["bad", 3]])).map((v) => [v.plate, v.priority])).toEqual([["bad", "Critical"], ["tamper", "Critical"], ["old", "High risk"]]);
    expect(repeatList(t.vehicles).map((v) => [v.plate, v.review])).toEqual([["bad", "Blacklist review"]]);
    expect(rewardList(t.vehicles, 120).map((v) => v.plate).sort()).toEqual(["clean", "tamper"]);
  });

  it("says what stands out, and nothing without alerts", () => {
    const t = trendsOf([car("a")], every("a", "phone", [40, 40, 20, 20]), from, to);
    const f = findingsOf(t, {});
    expect(f.find((x) => x.title === "Overall trend")).toMatchObject({ good: true });
    expect(f.find((x) => x.title === "Biggest improvement")?.text).toContain("Phone use");
    expect(findingsOf(trendsOf([car("a")], [], from, to), {})).toEqual([]);
  });
});

describe("reading the history", () => {
  const today = toDay("2026-06-30");
  const member = (id: string, a: number | null = null, b: number | null = null): Member => ({ id, key: id, plate: id, from: a, to: b });
  const reads = async (members: Member[], fail: (a: number, b: number) => boolean = () => false) => {
    const asked: [number, number][] = [];
    const run = collect(
      members,
      today,
      async (a, b) => {
        asked.push([a - today, b - today]);
        if (fail(a, b)) throw new Error("too slow");
        return [];
      },
      async () => {},
    );
    return { asked, error: await run.then(() => null, (e: Error) => e.message) };
  };

  it("starts with this week and then goes back", async () => {
    const m = member("a");
    const { asked } = await reads([m]);
    expect(asked.slice(0, 3)).toEqual([[-6, 0], [-13, -7], [-20, -14]]);
    expect([m.from! - today, m.to]).toEqual([-48, today]);
  });

  it("reads the last days again, and every day missed while it stood still", async () => {
    expect((await reads([member("a", today - 364, today)])).asked).toEqual([[-2, 0]]);
    expect((await reads([member("a", today - 364, today - 10)])).asked).toEqual([[-12, -6], [-5, 0]]);
  });

  it("gives a new vehicle its past without touching what the others have", async () => {
    const old = member("old", today - 300, today);
    const fresh = member("new");
    await reads([old, fresh]);
    expect([old.from! - today, fresh.from! - today]).toEqual([-300, -48]);
  });

  it("asks day by day when a week is too much", async () => {
    const m = member("a");
    const { asked, error } = await reads([m], (a, b) => b > a);
    expect(error).toBeNull();
    expect(asked.slice(0, 3)).toEqual([[-6, 0], [-6, -6], [-5, -5]]);
    expect(m.from! - today).toBe(-48);
  });

  it("never calls a day read when it was not", async () => {
    const m = member("a", today - 20, today);
    const { error } = await reads([m], (a) => a < today - 20);
    expect(error).toBe("too slow");
    expect(m).toMatchObject({ from: today - 20, to: today });
  });

  it("only reads from the databases", () => {
    for (const s of [true, false]) expect(() => assertReadOnly(admsDaysSql(s))).not.toThrow();
  });

  it("counts per hour and takes the larger count of two databases", () => {
    const row = (n: number, hour = 21) => ({ plate: "AB 1", day: dayText(today), hour, type: "smoke", n });
    const a = tally([row(2), { ...row(1), plate: "AB-1" }, row(4, 3), { ...row(9), type: "unknown" }]);
    expect(a).toHaveLength(1);
    expect([a[0].hours[21], a[0].hours[3]]).toEqual([3, 4]);
    expect(mergeDays([a, tally([row(5)])] as DayCount[][])).toEqual(a);
  });
});
