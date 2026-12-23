/**
 * ND test settings: the bot follows them (which checks run, names, order, fixes, tries), and saved settings are made
 * whole and validated.
 */
import { describe, expect, it } from "vitest";
import { runDummyTest, testReply } from "@/modules/nd/nd.bot";
import { completeConfig, ND_DEFAULT_CONFIG, ndTestConfigSchema, type NdTestConfig } from "@/modules/nd/nd.schema";
import type { NdVehicle } from "@/modules/nd/nd.source";

const vehicle = (dummy?: NdVehicle["dummy"]): NdVehicle =>
  ({ vehicleNo: "GLTE-512", site: "SKP", transporter: "T", deviceId: "D1", dummy }) as NdVehicle;

const withChange = (fn: (c: NdTestConfig) => void): NdTestConfig => {
  const c = structuredClone(ND_DEFAULT_CONFIG);
  fn(c);
  return c;
};

describe("ND bot follows the settings", () => {
  it("runs only the checks that are on, in their order, with their names", () => {
    const config = withChange((c) => {
      c.checks = [...c.checks].reverse();
      c.checks.find((x) => x.key === "ANGLE")!.enabled = false;
      c.checks.find((x) => x.key === "ONLINE")!.label = "Device online now";
    });
    const out = runDummyTest(vehicle(), 1, config);
    expect(out.status).toBe("OK");
    expect(out.checks.map((c) => c.key)).toEqual(["ADAS", "DSM", "ONLINE", "ACCOUNT"]);
    expect(out.checks.find((c) => c.key === "ONLINE")!.label).toBe("Device online now");
    expect(testReply("GLTE-512", out, 1, config.maxTries)).toContain("All 4 checks passed");
  });

  it("a failure on a check that is off does not count; the saved fix is used on the others", () => {
    const failing = vehicle({ fails: "ADAS", reason: "no forward collision alert", fix: "dummy fix" });
    const off = withChange((c) => void (c.checks.find((x) => x.key === "ADAS")!.enabled = false));
    expect(runDummyTest(failing, 1, off).status).toBe("OK");

    const custom = withChange((c) => void (c.checks.find((x) => x.key === "ADAS")!.fix = "Brake hard behind a car."));
    const out = runDummyTest(failing, 1, custom);
    expect(out.status).toBe("NOT_OK");
    expect(out.result).toContain("Fix: Brake hard behind a car.");
  });

  it("escalates after the configured number of tries", () => {
    const failing = vehicle({ fails: "DSM", reason: "no DSM alert", fix: "x" });
    const two = withChange((c) => void (c.maxTries = 2));
    expect(runDummyTest(failing, 1, two).status).toBe("NOT_OK");
    const out = runDummyTest(failing, 2, two);
    expect(out.status).toBe("ESCALATED");
    expect(testReply("GLTE-512", out, 2, 2)).toContain("after 2 tries");
  });
});

describe("ND settings are validated and made whole", () => {
  it("fills in checks and limits that were never saved", () => {
    const c = completeConfig({
      maxTries: 5,
      // TIME and FLEET were removed: a saved setting for them is dropped.
      checks: [{ key: "TIME", label: "Clock" }, { key: "ONLINE", label: "Online now", enabled: false }, { key: "FLEET" }],
    });
    expect(c.maxTries).toBe(5);
    expect(c.windowMinutes).toBe(60);
    expect(c.checks.map((x) => x.key)).toEqual(["ONLINE", "ACCOUNT", "DSM", "ADAS", "ANGLE"]);
    expect(c.checks[0]).toMatchObject({ key: "ONLINE", label: "Online now", enabled: false, params: { maxMinutesOffline: 10 } });
    expect(completeConfig(null)).toEqual(ND_DEFAULT_CONFIG);
  });

  it("refuses no checks on, a missing alert type, and bad limits", () => {
    expect(ndTestConfigSchema.safeParse(ND_DEFAULT_CONFIG).success).toBe(true);
    const allOff = withChange((c) => c.checks.forEach((x) => (x.enabled = false)));
    expect(ndTestConfigSchema.safeParse(allOff).success).toBe(false);
    const noAlarm = withChange((c) => void (c.checks.find((x) => x.key === "DSM")!.params.alarmTypes = []));
    expect(ndTestConfigSchema.safeParse(noAlarm).success).toBe(false);
    expect(ndTestConfigSchema.safeParse({ ...ND_DEFAULT_CONFIG, maxTries: 0 }).success).toBe(false);
    const twice = withChange((c) => void (c.checks[1] = { ...c.checks[0] }));
    expect(ndTestConfigSchema.safeParse(twice).success).toBe(false);
  });
});

describe("bot reply with checks left for the Core9 team", () => {
  it("says how many automatic checks passed and which are left to check by hand", async () => {
    const { testReply } = await import("@/modules/nd/nd.bot");
    const text = testReply(
      "ABC-1",
      {
        status: "OK",
        result: null,
        checks: [
          { key: "ACCOUNT", label: "Account", status: "OK" },
          { key: "ONLINE", label: "Online", status: "OK" },
          { key: "ANGLE", label: "Camera angle", status: "WAIT" },
        ],
      },
      1,
    );
    expect(text).toContain("All 2 automatic checks passed");
    expect(text).toContain("Still to check by hand: Camera angle");
  });
});
