import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The live ND source with a fake DriveSense: sign-in, plants, transporters, trips and an expired token.
vi.mock("@/lib/env", () => ({
  env: {
    NODE_ENV: "development",
    DRIVESENSE_API_URL: "https://drivesense.test/api",
    DRIVESENSE_USERNAME: "fs-bot",
    DRIVESENSE_PASSWORD: "test-only",
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
const ok = (result: unknown) => json({ success: true, message: "", result });

type Call = { url: string; auth: string | null };

function fakeDriveSense(opts: { expireFirstToken?: boolean } = {}) {
  const calls: Call[] = [];
  let tokens = 0;
  let expired = !!opts.expireFirstToken;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url, auth });
    if (url.endsWith("/api/Users/authenticate")) {
      const body = JSON.parse(String(init?.body));
      if (body.username !== "fs-bot" || body.password !== "test-only") return new Response("{}", { status: 400 });
      tokens += 1;
      return json({ token: `t${tokens}` });
    }
    if (auth === "Bearer t1" && expired) {
      expired = false;
      return new Response("", { status: 401 });
    }
    if (url.includes("/api/NdData/GetPlants"))
      return ok([
        { plantId: 1, plantCode: "SKP", plantName: "Sheikhupura" },
        { plantId: 2, plantCode: "KBF", plantName: "Kabirwala" },
        { plantId: 3, plantCode: "", plantName: "No code" },
      ]);
    if (url.includes("/api/NdData/GetTransporters"))
      return ok([{ transporterName: "Shah Carriers" }, { transporterName: "Al-Madina Goods" }, { transporterName: null }]);
    if (url.includes("/api/NdData/GetAllTripOrdersbyDate"))
      return ok({
        trips: [
          { tripId: 11, vehicleNumber: "glte-512", plantCode: "SKP", transporterName: "Al-Madina Goods", deviceNo: "MDVR1", status: "Created", dispatchDate: "2026-12-17T08:00:00", pO_No: "PO-9" },
          { tripId: 12, vehicleNumber: "GLTE-512", plantCode: "SKP", transporterName: "Al-Madina Goods", deviceNo: "MDVR1", status: "In Progress", dispatchDate: "2026-12-17T15:00:00", pO_No: "PO-10" },
          { tripId: 13, vehicleNumber: "OLD-1", plantCode: "SKP", transporterName: "X", deviceNo: "D", status: "Completed", dispatchDate: "2026-12-17T09:00:00" },
          { tripId: 14, vehicleNumber: null, transporterVehicleNo: "kbf 77", plantCode: "KBF", transporterName: "Shah Carriers", deviceNo: null, status: "Ready to Serve", dispatchDate: "2026-12-17T10:00:00" },
          { tripId: 15, vehicleNumber: "NOPLANT-1", plantCode: null, status: "Created" },
        ],
      });
    return new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls };
}

describe("ND live source (DriveSense)", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it("signs in once and maps plants and transporters", async () => {
    const { calls } = fakeDriveSense();
    const { driveSenseSource } = await import("@/modules/nd/nd.drivesense");
    const { siteName } = await import("@/modules/nd/nd.source");
    expect(await driveSenseSource.sites()).toEqual([
      { code: "KBF", name: "Kabirwala (KBF)" },
      { code: "SKP", name: "Sheikhupura (SKP)" },
    ]);
    expect(siteName("KBF")).toBe("Kabirwala (KBF)");
    expect(await driveSenseSource.transporters()).toEqual(["Al-Madina Goods", "Shah Carriers"]);
    // A second call is answered from the short cache.
    await driveSenseSource.sites();
    expect(calls.filter((c) => c.url.endsWith("Users/authenticate"))).toHaveLength(1);
    expect(calls.filter((c) => c.url.includes("GetPlants"))).toHaveLength(1);
    expect(calls.find((c) => c.url.includes("GetPlants"))?.auth).toBe("Bearer t1");
  });

  it("lists one vehicle per open trip, newest trip first, and finds a vehicle by number", async () => {
    const { calls } = fakeDriveSense();
    const { driveSenseSource } = await import("@/modules/nd/nd.drivesense");
    const all = await driveSenseSource.vehicles();
    expect(all.map((v) => [v.vehicleNo, v.site, v.transporter, v.deviceId, v.trip?.poNo, v.trip?.status])).toEqual([
      ["GLTE-512", "SKP", "Al-Madina Goods", "MDVR1", "PO-10", "In Progress"],
      ["KBF 77", "KBF", "Shah Carriers", "—", null, "Ready to Serve"],
    ]);
    expect((await driveSenseSource.vehicle("glte 512"))?.trip?.id).toBe(12);
    expect(await driveSenseSource.vehicle("OLD-1")).toBeUndefined();
    const url = new URL(calls.find((c) => c.url.includes("GetAllTripOrdersbyDate"))!.url);
    expect(url.searchParams.get("startDate")).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00$/);
    expect(url.searchParams.get("endDate")).toMatch(/^\d{4}-\d{2}-\d{2}T23:59:59$/);
    expect(url.searchParams.get("plantCode")).toBeNull();
    await driveSenseSource.vehicles("SKP");
    const perPlant = new URL(calls.filter((c) => c.url.includes("GetAllTripOrdersbyDate")).at(-1)!.url);
    expect(perPlant.searchParams.get("plantCode")).toBe("SKP");
  });

  it("signs in again when the token has expired", async () => {
    const { calls } = fakeDriveSense({ expireFirstToken: true });
    const { driveSenseSource } = await import("@/modules/nd/nd.drivesense");
    expect(await driveSenseSource.sites()).toHaveLength(2);
    expect(calls.filter((c) => c.url.endsWith("Users/authenticate"))).toHaveLength(2);
    expect(calls.filter((c) => c.url.includes("GetPlants")).at(-1)?.auth).toBe("Bearer t2");
  });

  it("gives a clear error when DriveSense cannot be reached, and tries again next time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));
    const { driveSenseSource, DriveSenseError } = await import("@/modules/nd/nd.drivesense");
    await expect(driveSenseSource.sites()).rejects.toBeInstanceOf(DriveSenseError);
    fakeDriveSense();
    expect(await driveSenseSource.sites()).toHaveLength(2);
  });

  it("says so when the address is a web page and not the API", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })));
    const { driveSenseSource } = await import("@/modules/nd/nd.drivesense");
    await expect(driveSenseSource.sites()).rejects.toThrow(/web page, not the DriveSense API/);
  });
});
