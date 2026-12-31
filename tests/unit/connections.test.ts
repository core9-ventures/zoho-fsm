import { afterEach, describe, expect, it, vi } from "vitest";
import { CONNECTIONS, connectionDef, mergeValues } from "@/modules/connections/connections.defs";
import { refreshSavedSettings, startSavedSettings, withSaved } from "@/lib/saved-settings";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const ds = connectionDef("drivesense")!;
const saved = { DRIVESENSE_API_URL: "https://a.test/api/", DRIVESENSE_USERNAME: "u", DRIVESENSE_PASSWORD: "old" };

describe("connections", () => {
  it("uses every server setting once and marks passwords, keys and links as secret", () => {
    const keys = CONNECTIONS.flatMap((c) => c.fields.map((f) => f.key));
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of CONNECTIONS.flatMap((c) => c.fields))
      if (/PASSWORD|SECRET|KEY|AUTH|EXPORT/.test(f.key)) expect(f.secret, f.key).toBe(true);
  });

  it("keeps the saved password while the address stays the same", () => {
    const r = mergeValues(ds, { ...saved, DRIVESENSE_USERNAME: "new", DRIVESENSE_PASSWORD: "" }, saved);
    expect(r).toEqual({ values: { ...saved, DRIVESENSE_USERNAME: "new" }, missing: {} });
  });

  it("never takes a saved password to another address", () => {
    const r = mergeValues(ds, { ...saved, DRIVESENSE_API_URL: "https://b.test/api/", DRIVESENSE_PASSWORD: "" }, saved);
    expect(r.values.DRIVESENSE_PASSWORD).toBe("");
    expect(Object.keys(r.missing)).toEqual(["DRIVESENSE_PASSWORD"]);
    // The link of the Job Tracker is a secret itself: a new link does not get the old header.
    const jt = connectionDef("jobtracker")!;
    const old = { JOBTRACKER_EXPORT_URL: "https://a.test/x?t=1", JOBTRACKER_AUTH_HEADER: "Bearer 1" };
    expect(mergeValues(jt, { JOBTRACKER_EXPORT_URL: "https://b.test/x" }, old).values.JOBTRACKER_AUTH_HEADER).toBe("");
    expect(mergeValues(jt, {}, old).values).toEqual(old);
  });

  it("takes Hetu with only an address, or with both the App ID and the secret", () => {
    const hetu = connectionDef("hetu")!;
    const url = { HETU_API_URL: "https://h.test" };
    const own = { ...url, HETU_APP_CID: "id", HETU_APP_SECRET: "s" };
    expect(mergeValues(hetu, url, null).missing).toEqual({});
    expect(Object.keys(mergeValues(hetu, { ...url, HETU_APP_CID: "id" }, null).missing)).toEqual(["HETU_APP_SECRET"]);
    expect(Object.keys(mergeValues(hetu, { ...url, HETU_APP_SECRET: "s" }, null).missing)).toEqual(["HETU_APP_CID"]);
    expect(mergeValues(hetu, { ...url, HETU_APP_CID: "id" }, own)).toEqual({ values: own, missing: {} });
    // Taking the App ID out goes back to the token of DriveSense, and the kept secret goes with it.
    expect(mergeValues(hetu, url, own)).toEqual({ values: { ...url, HETU_APP_CID: "", HETU_APP_SECRET: "" }, missing: {} });
  });

  it("asks for what is missing and for a real web address", () => {
    expect(Object.keys(mergeValues(ds, {}, null).missing)).toHaveLength(3);
    expect(mergeValues(ds, { ...saved, DRIVESENSE_API_URL: "a.test" }, null).missing).toHaveProperty("DRIVESENSE_API_URL");
  });
});

describe("saved settings", () => {
  afterEach(() => startSavedSettings(async () => ({})));

  it("lie over the server's own, also when they are empty, and stay when the database is away", async () => {
    let load = async (): Promise<Record<string, string>> => ({ A: "saved", B: "" });
    await startSavedSettings(() => load());
    expect(withSaved({ A: "server", B: "server", C: "server" })).toEqual({ A: "saved", B: "", C: "server" });
    load = async () => Promise.reject(new Error("away"));
    await refreshSavedSettings();
    expect(withSaved({ A: "server" }).A).toBe("saved");
    load = async () => ({});
    await refreshSavedSettings();
    expect(withSaved({ A: "server" }).A).toBe("server");
  });
});
