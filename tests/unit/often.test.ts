import { describe, expect, it } from "vitest";
import { mostUsed, readVisits, visited, type Visits } from "@/lib/often";
import { mainMove, nextStatuses, WORK_ORDER_STATUSES } from "@/modules/work-orders/work-order-status";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const times = (v: Visits, href: string, n: number, at = NOW) => Array.from({ length: n }).reduce<Visits>((a) => visited(a, href, at), v);

describe("screens a person opens often", () => {
  it("puts the most used first and leaves out a single look", () => {
    const v = visited(times(times({}, "/a", 2), "/b", 5), "/c", NOW);
    expect(mostUsed(v, ["/a", "/b", "/c"], NOW)).toEqual(["/b", "/a"]);
  });

  it("never offers a screen that is not in the menu now", () => {
    expect(mostUsed(times({}, "/secret", 9), ["/a"], NOW)).toEqual([]);
  });

  it("follows the work of today: old visits fade", () => {
    const v = times(times({}, "/old", 8, NOW - 56 * DAY), "/new", 3);
    expect(mostUsed(v, ["/old", "/new"], NOW)).toEqual(["/new"]);
  });

  it("stays small and survives broken storage", () => {
    let v: Visits = {};
    for (let i = 0; i < 90; i++) v = visited(v, `/${i}`, NOW + i);
    expect(Object.keys(v)).toHaveLength(60);
    expect(v["/89"]).toBeDefined();
    for (const bad of [null, "", "nope", "[]", "3", '{"/a":null,"/b":{"n":"x","at":1}}']) expect(readVisits(bad)).toEqual({});
  });
});

describe("the one main step of a job", () => {
  it("is always a step that is allowed", () => {
    for (const s of WORK_ORDER_STATUSES) {
      const moves = nextStatuses(s, "ADMIN");
      expect(moves).toContain(mainMove(s, moves));
    }
  });

  it("resumes a job on hold, and is nothing when nothing is allowed", () => {
    expect(mainMove("ON_HOLD", nextStatuses("ON_HOLD", "DISPATCHER"))).toBe("IN_PROGRESS");
    expect(mainMove("CLOSED", nextStatuses("CLOSED", "DISPATCHER"))).toBeUndefined();
  });
});
