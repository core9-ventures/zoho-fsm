import { describe, expect, it } from "vitest";
import { countDrives, drivesOf, hours, readFaces, shiftOf, spread, type Stretch } from "@/modules/tower/shift.rules";
import { speedsSql } from "@/modules/tower/shift.source";
import { assertReadOnly } from "@/modules/ds/integrations/hetu-sql";

const t0 = new Date("2027-01-04T03:00:00Z").getTime();
const at = (min: number) => new Date(t0 + min * 60_000);
/** One position a minute from `from` to `to`. */
const run = (from: number, to: number, speed = 60) => Array.from({ length: to - from + 1 }, (_, i) => ({ at: at(from + i), speed }));
const drive = (from: number, minutes: number, over: Partial<Stretch> = {}): Stretch => ({
  startAt: at(from),
  endAt: at(from + minutes),
  minutes,
  change: null,
  people: null,
  picture: null,
  reviewedAt: null,
  ...over,
});

describe("stretches of driving", () => {
  it("goes on through a short stop, and ends at one long enough to change drivers", () => {
    expect(drivesOf([...run(0, 30), ...run(31, 32, 0), ...run(33, 60)])).toMatchObject([{ minutes: 60 }]);
    expect(drivesOf([...run(0, 30), ...run(31, 35, 0), ...run(36, 60)])).toMatchObject([{ minutes: 30 }, { startAt: at(36), minutes: 24 }]);
  });

  it("keeps a few lost positions together, but not a long hole", () => {
    expect(drivesOf([...run(0, 30), ...run(38, 60)])).toMatchObject([{ minutes: 60 }]);
    expect(drivesOf([...run(0, 30), ...run(45, 60)])).toHaveLength(2);
  });

  it("does not count a parked vehicle, whatever the order of the positions", () => {
    expect(drivesOf(run(0, 300, 3))).toEqual([]);
    expect(drivesOf([])).toEqual([]);
    expect(drivesOf(run(0, 20).reverse())).toMatchObject([{ startAt: at(0), minutes: 20 }]);
  });
});

describe("time without a change", () => {
  const pic = { picture: "p" };
  const last = (list: Stretch[]) => {
    const { sure, most } = countDrives(list).at(-1)!;
    return { sure, most };
  };

  it("adds up the same driver and starts again with another one", () => {
    expect(last([drive(0, 150, pic), drive(160, 100, { ...pic, change: "SAME" })])).toEqual({ sure: 250, most: 250 });
    expect(last([drive(0, 150, pic), drive(160, 100, { ...pic, change: "CHANGED" })])).toEqual({ sure: 100, most: 100 });
  });

  it("never blames a driver for a stop nobody saw", () => {
    expect(last([drive(0, 150, pic), drive(160, 100, { change: "UNSURE" })])).toEqual({ sure: 100, most: 250 });
    // Unseen in the middle, then the first driver again: somebody else may have driven in between.
    expect(last([drive(0, 100, pic), drive(110, 100, { change: "UNSURE" }), drive(220, 100, { ...pic, change: "SAME" })])).toEqual({ sure: 100, most: 300 });
    // Another person after an unseen drive: that person may have started in the unseen one.
    expect(last([drive(0, 100, pic), drive(110, 100, { change: "UNSURE" }), drive(220, 100, { ...pic, change: "CHANGED" })])).toEqual({ sure: 100, most: 200 });
  });

  it("compares from the first clear picture on", () => {
    expect(last([drive(0, 60), drive(70, 100, pic), drive(180, 100, { ...pic, change: "SAME" })])).toEqual({ sure: 200, most: 260 });
  });

  it("believes a person about the exact stop", () => {
    expect(last([drive(0, 100), drive(110, 100, { change: "CHANGED", reviewedAt: at(500) })])).toEqual({ sure: 100, most: 100 });
  });

  it("starts from zero after a long rest", () => {
    expect(countDrives([drive(0, 200, pic), drive(200 + 480, 200, { ...pic, change: "SAME" })]).at(-1)).toMatchObject({ sure: 200, most: 200, rested: true });
  });
});

describe("one vehicle", () => {
  const state = (list: Stretch[], now: number) => shiftOf(countDrives(list), at(now));
  it("says over, not confirmed, soon or fine", () => {
    expect(state([drive(0, 241)], 1000)).toMatchObject({ state: "OVER", seen: "UNKNOWN", driving: false });
    expect(state([drive(0, 240)], 1000).state).toBe("OK");
    expect(state([drive(0, 200, { picture: "a" }), drive(210, 60, { change: "UNSURE" })], 1000)).toMatchObject({ state: "CHECK", seen: "ONE", most: 260 });
    expect(state([drive(0, 215)], 220)).toMatchObject({ state: "SOON", driving: true });
    expect(state([drive(0, 215)], 1000).state).toBe("OK");
    expect(state([], 0).state).toBe("NONE");
  });
  it("sees two drivers in a change or in one picture", () => {
    expect(state([drive(0, 60, { picture: "a", people: 2 })], 1000).seen).toBe("TWO");
    expect(state([drive(0, 60, { picture: "a" }), drive(70, 60, { picture: "b", change: "CHANGED" })], 1000).seen).toBe("TWO");
  });
});

describe("the answer of the AI", () => {
  it("counts only when it is sure and the face is clear", () => {
    expect(readFaces('{"face":true,"people":2,"same":"no","sure":95}')).toEqual({ face: true, people: 2, change: "CHANGED" });
    expect(readFaces('thinking {"x":1} so {"face":true,"people":1,"same":"yes","sure":90}')).toMatchObject({ change: "SAME" });
    expect(readFaces('{"face":true,"people":1,"same":"yes","sure":60}')).toMatchObject({ change: "UNSURE" });
    expect(readFaces('{"face":false,"people":0,"same":"no","sure":99}')).toMatchObject({ face: false, change: "UNSURE" });
    expect(readFaces("I cannot help with that.")).toBeNull();
  });
});

it("takes pictures from all over the drive", () => {
  expect(spread([1])).toEqual([1]);
  expect(spread([1, 2])).toHaveLength(2);
  expect(spread(Array.from({ length: 20 }, (_, i) => i))).toEqual([10, 3, 17]);
});

it("only reads, and writes hours in words", () => {
  expect(() => assertReadOnly(speedsSql(3))).not.toThrow();
  expect([hours(45), hours(240), hours(275)]).toEqual(["45 min", "4 h", "4 h 35 min"]);
});
