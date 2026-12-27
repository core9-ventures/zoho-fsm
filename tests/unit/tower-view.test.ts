import { describe, expect, it, vi } from "vitest";
import { inHealthTab, OFFLINE_AGES, offlineAge } from "@/modules/tower/tower.rules";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ds/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/modules/tower/tower.service", () => ({ towerService: {} }));
const { towerScope } = await import("@/modules/tower/tower.scope");

const read = new Date("2026-12-20T10:00:00Z");
const seen = (days: number) => ({ checkedAt: read, lastSeenAt: new Date(read.getTime() - days * 86_400_000) });

describe("how long a vehicle has been offline", () => {
  it.each([
    [3, "short"],
    [10, "short"],
    [10.1, "redo"],
    [30, "redo"],
    [31, "long"],
  ])("%s days is %s", (days, key) => expect(offlineAge(seen(days))).toBe(key));

  it("says never online when there is no date, and every group has a list", () => {
    expect(offlineAge({ checkedAt: read, lastSeenAt: null })).toBe("never");
    expect(OFFLINE_AGES.map((a) => a.key)).toEqual(["short", "redo", "long", "never"]);
  });

  it("splits online into working and not alerting", () => {
    const at = (state: "WORKING" | "SILENT", tab: "working" | "online") => inHealthTab({ state, blocked: 0 }, tab);
    expect([at("WORKING", "working"), at("SILENT", "working"), at("SILENT", "online")]).toEqual([true, false, true]);
  });
});

describe("Monitoring shows one client, with the fleets ticked at the top", () => {
  const client = { id: "c1", key: "ul" } as Parameters<typeof towerScope>[0]["client"];
  const keep = (viewFleets: string[], fleet: string | null) => towerScope({ client, viewFleets }).keep!({ fleet, transporter: null });

  it("asks for that client only", () => expect(towerScope({ client, viewFleets: [] }).customerId).toBe("c1"));
  it("keeps every fleet when none is ticked", () => expect([keep([], "P NLC"), keep([], null)]).toEqual([true, true]));
  it("takes a fleet by its name or its type", () =>
    expect([keep(["P NLC"], "P NLC"), keep(["Primary"], "P NLC"), keep(["Secondary"], "P NLC"), keep(["Primary"], null)]).toEqual([true, true, false, false]));
});
