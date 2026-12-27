import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ health: vi.fn(), alertCounts: vi.fn(), cases: vi.fn(), dashOf: vi.fn(), fleetOf: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ dbFor: () => ({}) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/modules/overview/overview.service", () => ({ dashOf: mocks.dashOf, fleetOf: mocks.fleetOf }));
vi.mock("@/modules/tower", async () => ({ ...(await import("@/modules/tower/tower.rules")), towerScope: () => ({}), towerService: mocks }));
const { homeOf, weekNote } = await import("@/modules/overview/home");

const at = new Date("2026-12-20T10:00:00Z");
const car = (plate: string, state: string, daysAway = 0, blocked = 0) => ({
  id: plate,
  plate,
  state,
  blocked,
  tower: { checkedAt: at, lastSeenAt: new Date(at.getTime() - daysAway * 86_400_000) },
});
type Args = Parameters<typeof homeOf>;
const context = (key: string) => ({ user: {}, ds: { client: { key }, viewFleets: [] }, open: () => true }) as unknown as Args[1];
const page = (key: string) => ({ key, label: key, hint: "", tabs: [] });
const modules = [{ key: "m", label: "M", icon: "x", pages: [page("tower/health"), page("devices/stock"), page("nd/trips")] }] as unknown as Args[0];
const counter = (label: string, over = {}) => ({ label, value: 5, hint: "h", href: "/x", todo: label, ...over });

beforeEach(() => {
  mocks.health.mockResolvedValue([car("A", "WORKING"), car("B", "OFFLINE", 5), car("C", "OFFLINE", 20), car("D", "SILENT", 0, 3)]);
  mocks.alertCounts.mockResolvedValue({
    perDay: Array(14).fill(10),
    serious: new Map([
      ["A", { high: 3000, driver: 10 }],
      ["C", { high: 400, driver: 400 }],
    ]),
  });
  mocks.cases.mockResolvedValue([]);
  mocks.fleetOf.mockResolvedValue({ fleet: { records: [] }, n: { active: 3, totalFleet: 4, pending: 1 } });
  mocks.dashOf.mockResolvedValue({ counters: [counter("repair"), counter("faulty", { shared: true })], charts: [] });
});

describe("Home for the office", () => {
  it("sorts the work by who does it, and names the vehicles", async () => {
    const { jobs } = await homeOf(modules, context("ul"));
    expect(jobs.visit.map((j) => [j.action, j.vehicles])).toEqual([["Plan a redo", ["C"]]]);
    expect(jobs.call.map((j) => j.vehicles)).toEqual(expect.arrayContaining([["B"], ["D"], ["C"]]));
    expect(jobs.office.map((j) => j.action)).toEqual(["Check the camera setting", "repair", "Test the device"]);
  });

  it("keeps what all clients share apart, and reads ND for Nestlé only", async () => {
    expect((await homeOf(modules, context("ul"))).shared.map((j) => j.action)).toEqual(["faulty"]);
    expect(mocks.dashOf.mock.calls.map(([k]) => k)).not.toContain("nd/trips");
    await homeOf(modules, context("ne"));
    expect(mocks.dashOf.mock.calls.map(([k]) => k)).toContain("nd/trips");
  });

  it("says how the client is doing, and never shows an unknown service share as zero", async () => {
    const { facts } = await homeOf(modules, context("ul"));
    expect(facts.map((f) => [f.label, f.value])).toEqual([
      ["Vehicles online", "50%"],
      ["Device installed", "3 of 4"],
      ["Serviced this quarter", "Not known"],
      ["Driving alerts, last 7 days", "70"],
    ]);
  });

  it("names a part that could not be read and still shows the rest", async () => {
    mocks.health.mockRejectedValue(new Error("down"));
    const { failed, jobs } = await homeOf(modules, context("ul"));
    expect(failed).toEqual(["Vehicle health"]);
    expect(jobs.office.length).toBeGreaterThan(0);
  });

  it.each([
    [110, 100, "10% more than the week before"],
    [80, 100, "20% fewer than the week before"],
    [100, 100, "Same as the week before"],
    [5, 0, "Nothing to compare with yet"],
  ])("%s against %s: %s", (now, before, note) => expect(weekNote(now, before)).toBe(note));
});
