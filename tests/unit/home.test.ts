import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ health: vi.fn(), alertCounts: vi.fn(), cases: vi.fn(), dashOf: vi.fn(), fleetOf: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ dbFor: () => ({}) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/modules/overview/overview.service", () => ({ dashOf: mocks.dashOf, fleetOf: mocks.fleetOf }));
vi.mock("@/modules/tower", async () => ({ ...(await import("@/modules/tower/tower.rules")), towerScope: () => ({}), towerService: mocks }));
const { clientCards, homeOf, ndHomeOf, weekNote } = await import("@/modules/overview/home");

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

  it("keeps what all clients share apart, and leaves ND to its own home", async () => {
    expect((await homeOf(modules, context("ul"))).shared.map((j) => j.action)).toEqual(["faulty"]);
    expect(mocks.dashOf.mock.calls.map(([k]) => k)).not.toContain("nd/trips");
    await homeOf(modules, context("ne"));
    expect(mocks.dashOf.mock.calls.map(([k]) => k)).not.toContain("nd/trips");
  });

  it("shows ND its own figures and work, and names what could not be read", async () => {
    const nd = [{ key: "nd-trips", label: "Trips", icon: "nd", pages: [page("nd/trips"), page("nd/chat"), page("nd/sites")] }, ...modules] as unknown as Args[0];
    mocks.dashOf.mockImplementation(async (key: string) => {
      if (key === "nd/chat") throw new Error("down");
      return { counters: [counter("on the road", { todo: undefined }), counter("warned", { who: "call" })], charts: [], whole: "Nestlé Dedicated" };
    });
    const view = await ndHomeOf(nd, context("ne"));
    mocks.dashOf.mockReset();
    expect(view.facts.map((f) => [f.label, f.value])).toEqual([["on the road", "5"]]);
    expect(view.jobs.call.map((j) => j.action)).toEqual(["warned"]);
    expect([view.shared, view.failed]).toEqual([[], ["nd/chat"]]);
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

  it("shows the control tower: health, safety and trends of the picked client", async () => {
    mocks.alertCounts.mockResolvedValue({ perDay: Array(14).fill(10), highNew: 7, serious: new Map() });
    mocks.cases.mockResolvedValue([{ closedAt: null, vehicle: { plate: "A" } }, { closedAt: at, vehicle: { plate: "B" } }]);
    mocks.dashOf.mockImplementation(async (key: string) => ({ counters: key === "tower/trends" ? [counter("rate"), counter("critical"), counter("risky")] : [], charts: [] }));
    const { tower } = await homeOf(modules, context("ul"));
    expect(tower?.map((t) => [t.title, ...t.numbers.map((k) => k.value)])).toEqual([["Vehicle health", 2, 1], ["Safety alerts", 7, 1], ["Trend analysis", 5, 5]]);
    expect(tower?.[0].chart).toMatchObject({ parts: [{ value: 1 }, { value: 1 }, { value: 2 }] });
  });

  it("leaves out the control tower pages a person may not open, and without a picked client", async () => {
    const some = { ...context("ul"), open: (href: string) => href === "/tower/health" } as unknown as Args[1];
    expect((await homeOf(modules, some)).tower?.map((t) => t.title)).toEqual(["Vehicle health"]);
    expect((await homeOf(modules, { ...context("ul"), ds: null } as unknown as Args[1])).tower).toBeUndefined();
  });

  it("gives every client a card of its own vehicles, urgent work first", async () => {
    const of = (customerId: string, row: object) => ({ ...row, customerId });
    mocks.health.mockResolvedValue([of("1", car("A", "WORKING")), of("1", car("B", "OFFLINE", 5)), of("1", car("C", "OFFLINE", 20)), of("2", car("D", "WORKING"))]);
    const c = { ...context("ul"), ds: { clients: [{ id: "1", key: "ul", name: "One" }, { id: "2", key: "mg", name: "Two" }, { id: "3", key: "x", name: "New" }] } } as unknown as Args[1];
    const { clients, failed } = await clientCards(c);
    expect(failed).toBe(false);
    expect(clients.map((x) => [x.client.name, x.online?.value, x.jobs.map((j) => j.action)])).toEqual([
      ["One", "33%", ["Plan a redo", "Ask why the vehicle is offline"]],
      ["Two", "100%", []],
      ["New", "Not known", []],
    ]);
    mocks.health.mockRejectedValue(new Error("down"));
    expect((await clientCards(c)).clients).toHaveLength(3);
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
