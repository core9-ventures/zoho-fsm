/**
 * The Hetu client: signs in with the app ID and secret, sends the token as is, signs in again on code 401, reads both
 * alarm lists (each alert once, only the types asked for) and counts an alert's files.
 */
import { describe, expect, it } from "vitest";
import { createHetuClient } from "@/modules/nd/nd.hetu";

type Call = { url: string; init?: RequestInit };

function fakeHetu(opts: { expire?: boolean; borrow?: () => Promise<string> } = {}) {
  const calls: Call[] = [];
  let tokens = 0;
  let rejectedOnce = false;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/sys/login")) {
      tokens++;
      return json({ code: 200, data: { Authorization: `tok-${tokens}`, expiresIn: 7200 } });
    }
    const auth = new Headers(init?.headers).get("authorization");
    if (opts.expire && !rejectedOnce) {
      rejectedOnce = true;
      return json({ code: 401, message: "token expired" });
    }
    if (!auth?.startsWith("tok-")) return json({ code: 401 });
    if (url.includes("alarm/commonAlarm/list"))
      return json({
        code: 200,
        data: [
          { alarmNo: "A1", licenseNum: "COR-2615", alarmType: "fatigueDriving", startTime: "2026-12-22 10:00:00", fileNum: 4, location: "M-2" },
          { alarmNo: "A2", licenseNum: "COR-2615", alarmType: "speedingAlarm", startTime: "2026-12-22 10:05:00", fileNum: 0 },
          { alarmNo: "A3", licenseNum: "COR-2615", alarmType: "smoke", startTime: "2026-12-22T10:10", fileNum: null },
        ],
      });
    if (url.includes("alarm/asAlarm/list"))
      return json({ code: 200, data: [{ alarmNo: "A1", licenseNum: "COR-2615", alarmType: "fatigueDriving", startTime: "2026-12-22 10:00:00", fileNum: 4 }] });
    if (url.includes("alarm/file/list"))
      return json({ code: 200, data: [{ alarmNo: "A3" }, { alarmNo: "A3" }, { alarmNo: "OTHER" }] });
    return json({ code: 404 });
  }) as typeof fetch;
  const token = opts.borrow
    ? ({ kind: "borrow", load: opts.borrow } as const)
    : ({ kind: "login", loginPath: "sys/login", appCid: "cid", appSecret: "secret" } as const);
  const client = createHetuClient({ url: "http://hetu.test/vehicle-openapi", token }, fetchImpl);
  return { client, calls, tokenCount: () => tokens };
}

describe("Hetu client", () => {
  it("signs in once, sends the token as is, and reads both alarm lists", async () => {
    const { client, calls, tokenCount } = fakeHetu();
    const rows = await client.alerts(["COR-2615"], ["fatigueDriving", "smoke"], "2026-12-22 09:00:00", "2026-12-22 11:00:00");
    // Only the types asked for, each alert once, newest first; "10:10" becomes "10:10:00".
    expect(rows.map((r) => [r.alarmNo, r.alarmType, r.at, r.files])).toEqual([
      ["A3", "smoke", "2026-12-22 10:10:00", null],
      ["A1", "fatigueDriving", "2026-12-22 10:00:00", 4],
    ]);
    expect(rows[1].location).toBe("M-2");

    const login = calls.find((c) => c.url.endsWith("/sys/login"))!;
    expect(login.url).toBe("http://hetu.test/vehicle-openapi/sys/login");
    expect(JSON.parse(String(login.init?.body))).toEqual({ appCid: "cid", appSecret: "secret" });
    const list = calls.find((c) => c.url.includes("commonAlarm"))!;
    expect(new Headers(list.init?.headers).get("authorization")).toBe("tok-1");
    const q = new URL(list.url).searchParams;
    expect(q.get("licenseNum")).toBe("COR-2615");
    expect(q.get("alarmType")).toBe("fatigueDriving,smoke");
    expect(q.get("startTime")).toBe("2026-12-22 09:00:00");
    // asAlarm takes one numeric type only: asked for all, filtered here.
    const safety = new URL(calls.find((c) => c.url.includes("asAlarm"))!.url).searchParams;
    expect(safety.has("alarmType")).toBe(false);

    // A second, different question reuses the token.
    await client.alerts(["COR-2615"], ["smoke"], "2026-12-22 09:00:00", "2026-12-22 11:00:00");
    expect(tokenCount()).toBe(1);
  });

  it("signs in again when Hetu answers code 401", async () => {
    const { client, tokenCount } = fakeHetu({ expire: true });
    const rows = await client.alerts(["COR-2615"], ["fatigueDriving"], "2026-12-22 09:00:00", "2026-12-22 11:00:00");
    expect(rows.map((r) => r.alarmNo)).toEqual(["A1"]);
    expect(tokenCount()).toBe(2);
  });

  it("counts the photos/videos of one alert from the file list", async () => {
    const { client } = fakeHetu();
    const [a3] = await client.alerts(["COR-2615"], ["smoke"], "2026-12-22 09:00:00", "2026-12-22 11:00:00");
    expect(await client.fileCount(a3, "2026-12-22 11:00:00")).toBe(2);
  });

  it("asks nothing for no vehicles or no types", async () => {
    const { client, calls } = fakeHetu();
    expect(await client.alerts([], ["smoke"], "a", "b")).toEqual([]);
    expect(await client.alerts(["X"], [], "a", "b")).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("uses the token borrowed from DriveSense and never signs in itself", async () => {
    let borrowed = 0;
    const { client, calls, tokenCount } = fakeHetu({ expire: true, borrow: async () => `tok-ds-${++borrowed}` });
    const rows = await client.alerts(["COR-2615"], ["fatigueDriving"], "2026-12-22 09:00:00", "2026-12-22 11:00:00");
    expect(rows.map((r) => r.alarmNo)).toEqual(["A1"]);
    // Code 401 once: DriveSense is asked again, Hetu's sign-in is never called.
    expect(borrowed).toBe(2);
    expect(tokenCount()).toBe(0);
    expect(calls.some((c) => c.url.endsWith("/sys/login"))).toBe(false);
    expect(new Headers(calls.at(-1)!.init?.headers).get("authorization")).toBe("tok-ds-2");
  });

  it("fails clearly when DriveSense has no token", async () => {
    const { client } = fakeHetu({ borrow: async () => "" });
    await expect(client.alerts(["COR-2615"], ["smoke"], "a", "b")).rejects.toThrow(/no Hetu token/);
  });
});
