/**
 * Non Dedicated (ND): the rule-based bot, Bot 1 "Vehicle Testing" of the ND manual.
 *
 * DUMMY for now: the result comes from the dummy vehicle data in nd.source.ts, not from DriveSense. When the APIs are
 * ready, replace `runDummyTest` with the real checks (DriveSense account, online, DSM and ADAS alerts, Qwen camera
 * angle, device time, Hetu fleet vs TMS). The messages and the "check again" handling stay the same.
 */
import { ND_DEFAULT_CONFIG, type NdCheck, type NdTestConfig, type NdTestStatus } from "./nd.schema";
import { vehicleKey, type NdVehicle } from "./nd.source";

export const BOT_NAME = "ND Bot";

export type TestOutcome = { status: Exclude<NdTestStatus, "WAITING">; checks: NdCheck[]; result: string | null };

/**
 * The dummy test on try `attempt` (1, 2, 3…), following the ND test settings: only the checks that are turned on run,
 * in their order and with their names, and a failure on a check that is turned off does not count.
 */
export function runDummyTest(vehicle: NdVehicle | undefined, attempt: number, config: NdTestConfig = ND_DEFAULT_CONFIG): TestOutcome {
  const on = config.checks.filter((c) => c.enabled);
  const escalate = attempt >= config.maxTries;
  if (!vehicle) {
    const checks: NdCheck[] = on.map((c, i) =>
      c.key === "ACCOUNT" || (i === 0 && !on.some((x) => x.key === "ACCOUNT"))
        ? { key: c.key, label: c.label, status: "FAIL", note: "This vehicle is not in the device list." }
        : { key: c.key, label: c.label, status: "WAIT" },
    );
    const result = "The vehicle is not in the device list. Fix: check the vehicle number, or ask the Core9 team to add it.";
    return { status: escalate ? "ESCALATED" : "NOT_OK", checks, result };
  }
  const problem = vehicle.dummy;
  const failing = problem && on.find((c) => c.key === problem.fails);
  const fixed = !failing || (problem!.fixedOnTry !== undefined && attempt >= problem!.fixedOnTry);
  const checks: NdCheck[] = on.map((c) =>
    !fixed && c.key === failing!.key
      ? { key: c.key, label: c.label, status: "FAIL", note: problem!.reason }
      : { key: c.key, label: c.label, status: "OK" },
  );
  if (fixed) return { status: "OK", checks, result: null };
  return {
    status: escalate ? "ESCALATED" : "NOT_OK",
    checks,
    result: `${failing!.label}: ${problem!.reason}. Fix: ${failing!.fix?.trim() || problem!.fix}`,
  };
}

/** What the bot says in the chat about a test. */
export function testReply(vehicleNo: string, outcome: TestOutcome, attempt: number, maxTries: number = ND_DEFAULT_CONFIG.maxTries): string {
  if (outcome.status === "OK")
    return `${vehicleNo}: Testing OK ✔ All ${outcome.checks.length} check${outcome.checks.length === 1 ? "" : "s"} passed. The vehicle can start its trip.`;
  if (outcome.status === "ESCALATED")
    return `${vehicleNo}: Escalated ✖ still failing after ${maxTries} ${maxTries === 1 ? "try" : "tries"}. ${outcome.result ?? ""} The Core9 ND team will call the site.`.trim();
  return `${vehicleNo}: Not OK ✖ (try ${attempt} of ${maxTries}). ${outcome.result ?? ""} Then send "check again" or "dobara".`;
}

/** "check again", "dobara" (Roman Urdu), "دوبارہ" (Urdu). */
export const asksRetest = (text: string) => /\b(check\s*again|re-?check|retest|dobara|dubara)\b|دوبارہ/i.test(text);

/** The first known vehicle named in a message ("GLTE-512 alerts", "cor 2601 jw-3541 check alerts"). */
export function vehicleInText(text: string, vehicles: NdVehicle[]): NdVehicle | undefined {
  const words = text.toUpperCase().split(/\s+/);
  // A number may be written as one word ("GLTE-512") or two ("GLTE 512").
  const candidates = new Set<string>();
  words.forEach((w, i) => {
    candidates.add(vehicleKey(w));
    if (words[i + 1]) candidates.add(vehicleKey(w + words[i + 1]));
  });
  return vehicles.find((v) => candidates.has(vehicleKey(v.vehicleNo)));
}
