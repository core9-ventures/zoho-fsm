/**
 * Non Dedicated (ND): the rule-based bot, Bot 1 "Vehicle Testing" of the ND manual.
 *
 * With DriveSense set up (.env) the test is LIVE: nd.checks.ts asks the DriveSense alert APIs. Without it (and in the
 * tests) `runDummyTest` below gives the result from the dummy vehicle data in nd.source.ts.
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
        ? { key: c.key, label: c.label, status: "FAIL", note: "This vehicle is not in the device list.", fix: "Check the vehicle number, or ask the Core9 team to add it." }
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
      ? { key: c.key, label: c.label, status: "FAIL", note: problem!.reason, fix: failing!.fix?.trim() || problem!.fix }
      : { key: c.key, label: c.label, status: "OK" },
  );
  if (fixed) return { status: "OK", checks, result: null };
  return {
    status: escalate ? "ESCALATED" : "NOT_OK",
    checks,
    result: `${failing!.label}: ${problem!.reason}. Fix: ${failing!.fix?.trim() || problem!.fix}`,
  };
}

/**
 * What the bot says in the chat about a test, one item per line so it reads easily (the chat shows the first line as
 * the heading, "✖ …" lines as failed checks and "Fix: …" lines as what to do):
 *
 *   TAA-889 · Not OK ✖
 *   Try 1 of 3
 *
 *   ✖ Forward Collision (ADAS) alert
 *   0 ADAS alerts in the last 220 minutes (need 1)
 *   Fix: Drive towards a vehicle or wall slowly…
 *
 *   When it is fixed, send "check again" or "dobara".
 */
export function testReply(
  vehicleNo: string,
  outcome: TestOutcome,
  attempt: number,
  maxTries: number = ND_DEFAULT_CONFIG.maxTries,
  /** The last line of a Not OK answer: what to send once it is fixed. */
  again = 'When it is fixed, send "check again" or "dobara".',
): string {
  if (outcome.status === "OK") {
    const passed = outcome.checks.filter((c) => c.status === "OK").length;
    const byHand = outcome.checks.filter((c) => c.status === "WAIT");
    const all = byHand.length ? `${passed} automatic check${passed === 1 ? "" : "s"}` : `${passed} check${passed === 1 ? "" : "s"}`;
    return [
      `${vehicleNo} · Testing OK ✔`,
      `${passed === 1 ? `The ${all}` : `All ${all}`} passed. The vehicle can start its trip.`,
      ...(byHand.length ? [`Still to check by hand: ${byHand.map((c) => c.label).join(", ")}.`] : []),
    ].join("\n");
  }
  const failed = outcome.checks.filter((c) => c.status === "FAIL");
  const problems = failed.length
    ? failed.flatMap((c) => ["", `✖ ${c.label}`, ...(c.note ? [c.note.replace(/\.$/, "")] : []), ...(c.fix ? [`Fix: ${c.fix}`] : [])])
    : outcome.result
      ? ["", outcome.result]
      : [];
  if (outcome.status === "ESCALATED")
    return [
      `${vehicleNo} · Escalated ✖`,
      `Still failing after ${maxTries} ${maxTries === 1 ? "try" : "tries"}. The Core9 ND team will call the site.`,
      ...problems,
    ].join("\n");
  return [`${vehicleNo} · Not OK ✖`, `Try ${attempt} of ${maxTries}`, ...problems, "", again].join("\n");
}

export const NO_ALERT_NOTE = "No DSM alert from this vehicle yet";
export const NO_ALERT_FIX = "Please generate an alert (for example the driver closes the eyes for 3 seconds), then we will be able to verify it.";

/**
 * A DSM check that failed because the vehicle sent no DSM alert at all (not because of missing photos/videos) says
 * so plainly: the gate has to make one. Changes the outcome in place and says whether it did.
 */
export function explainNoAlert(outcome: TestOutcome): boolean {
  const dsm = outcome.checks.find((c) => c.key === "DSM" && c.status === "FAIL" && /^0 DSM alerts?\b/.test(c.note ?? ""));
  if (!dsm) return false;
  // "0 DSM alerts in the last 60 minutes (need 1)" → "No DSM alert from this vehicle in the last 60 minutes"
  dsm.note = (dsm.note ?? "").replace(/^0 DSM alerts? in/, "No DSM alert from this vehicle in").replace(/\s*\(need \d+\)$/, "");
  dsm.fix = NO_ALERT_FIX;
  outcome.result = `${dsm.label}: ${NO_ALERT_NOTE}. Fix: ${NO_ALERT_FIX}`;
  return true;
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
