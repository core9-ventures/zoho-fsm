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
    if (url.includes("/api/NdData/GetAllTripOrdersbyDate") && new URL(url).searchParams.get("status") === "In Progress")
      return ok({
        trips: [
          { tripId: 21, vehicleNumber: "run-1", plantCode: "SKP", transporterName: "Al-Madina Goods", deviceNo: "MDVR9", status: "In Progress", dispatchDate: "2026-12-20T08:00:00", inProgressOn: "2026-12-20T10:15:00.123", pO_No: "PO-21" },
          { tripId: 22, vehicleNumber: "RUN-2", plantCode: "KBF", transporterName: "Shah Carriers", deviceNo: "MDVR8", status: "In Progress", dispatchDate: "2026-12-20 09:00", inProgressOn: null },
          // The API filters by status; anything else that slips through is left out.
          { tripId: 23, vehicleNumber: "DONE-3", plantCode: "SKP", status: "Completed", dispatchDate: "2026-12-20T09:00:00" },
        ],
      });
    if (url.includes("DetailsByAlarmTypeAndLicenseNum")) {
      const body = JSON.parse(String(init?.body)) as { processStatus: number };
      const nd = url.includes("GetNDSafetyLedger");
      const row = (alarmNo: string, startTime: string, extra: Record<string, unknown> = {}) => ({
        alarmNo,
        licenseNum: "RUN-1",
        alarmType: "probeOcclusionAlarm",
        alertMappingName: "Possible Collision",
        startTime,
        location: " M-2 ",
        driverName: "never read",
        ...extra,
      });
      if (nd && body.processStatus === 0) return json([row("A1", "2026-12-20 11:00:00")]);
      if (nd && body.processStatus === 1) return json([row("A2", "2026-12-20T12:30:00", { alarmSubType: "Tampered" })]);
      // The main ledger repeats A1 and adds one more.
      if (body.processStatus === 0) return json([row("A1", "2026-12-20 11:00:00"), row("A3", "2026-12-20 13:00:00", { alarmType: "driverAnomaly" })]);
      return json([]);
    }
    if (url.includes("/api/NdData/GetAllTripOrdersbyDate"))
      return ok({
        trips: [
          { tripId: 11, vehicleNumber: "glte-512", plantCode: "SKP", transporterName: "Al-Madina Goods", deviceNo: "MDVR1", status: "Created", dispatchDate: "2026-12-17T08:00:00", pO_No: "PO-9" },
          { tripId: 12, vehicleNumber: "GLTE-512", plantCode: "SKP", transporterName: "Al-Madina Goods", deviceNo: "MDVR1", status: "In Progress", dispatchDate: "2026-12-17T15:00:00", pO_No: "PO-10" },
          { tripId: 13, vehicleNumber: "OLD-1", plantCode: "SKP", transporterName: "X", deviceNo: "D", status: "Completed", dispatchDate: "2026-12-17T09:00:00" },
          { tripId: 14, vehicleNumber: null, transporterVehicleNo: "kbf 77", plantCode: "KBF", transporterName: "Shah Carriers", deviceNo: null, status: "created ", dispatchDate: "2026-12-17T10:00:00" },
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

  it("lists one vehicle per trip that has not started (Created), and finds a vehicle by number", async () => {
    const { calls } = fakeDriveSense();
    const { driveSenseSource } = await import("@/modules/nd/nd.drivesense");
    const all = await driveSenseSource.vehicles();
    expect(all.map((v) => [v.vehicleNo, v.site, v.transporter, v.deviceId, v.trip?.poNo, v.trip?.status])).toEqual([
      ["GLTE-512", "SKP", "Al-Madina Goods", "MDVR1", "PO-9", "Created"],
      ["KBF 77", "KBF", "Shah Carriers", "—", null, "created "],
    ]);
    // The In Progress trip of the same vehicle is left out: the tests are done before the trip starts.
    expect((await driveSenseSource.vehicle("glte 512"))?.trip?.id).toBe(11);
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

  it("lists the trips in progress with their start time", async () => {
    const { calls } = fakeDriveSense();
    const { driveSenseSource } = await import("@/modules/nd/nd.drivesense");
    const running = await driveSenseSource.runningVehicles();
    expect(running.map((v) => [v.vehicleNo, v.site, v.trip?.status, v.trip?.startedAt])).toEqual([
      ["RUN-1", "SKP", "In Progress", "2026-12-20 10:15:00"],
      // No start time: the dispatch date stands in.
      ["RUN-2", "KBF", "In Progress", "2026-12-20 09:00:00"],
    ]);
    const url = new URL(calls.find((c) => c.url.includes("status=In"))!.url);
    expect(url.searchParams.get("status")).toBe("In Progress");
    // A trip on the road may have been dispatched days ago: the window starts a week back.
    const days = (Date.now() - new Date(`${url.searchParams.get("startDate")}Z`).getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(6);
    expect(days).toBeLessThan(8.1);
  });

  it("lists the alerts of both ledgers once each, newest first", async () => {
    const { calls } = fakeDriveSense();
    const { driveSenseTamper } = await import("@/modules/nd/nd.drivesense");
    const alerts = await driveSenseTamper.alertList(["RUN-1"], ["probeOcclusionAlarm", "driverAnomaly"], "2026-12-20 10:15:00");
    expect(alerts).toEqual([
      { alarmNo: "A3", vehicleNo: "RUN-1", alarmType: "driverAnomaly", name: "Possible Collision", at: "2026-12-20 13:00:00", subType: null, location: "M-2" },
      { alarmNo: "A2", vehicleNo: "RUN-1", alarmType: "probeOcclusionAlarm", name: "Possible Collision", at: "2026-12-20 12:30:00", subType: "Tampered", location: "M-2" },
      { alarmNo: "A1", vehicleNo: "RUN-1", alarmType: "probeOcclusionAlarm", name: "Possible Collision", at: "2026-12-20 11:00:00", subType: null, location: "M-2" },
    ]);
    const detailCalls = calls.filter((c) => c.url.includes("DetailsByAlarmTypeAndLicenseNum"));
    expect(detailCalls).toHaveLength(4);
    // Kept for a short time: asking again does not call DriveSense.
    await driveSenseTamper.alertList(["RUN-1"], ["driverAnomaly", "probeOcclusionAlarm"], "2026-12-20 10:15:00");
    expect(calls.filter((c) => c.url.includes("DetailsByAlarmTypeAndLicenseNum"))).toHaveLength(4);
  });
});
