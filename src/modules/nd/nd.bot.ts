/**
 * Non Dedicated (ND): the rule-based bot, Bot 1 "Vehicle Testing" of the ND manual.
 *
 * DUMMY for now: the result comes from the dummy vehicle data in nd.source.ts, not from DriveSense. When the APIs are
 * ready, replace `runDummyTest` with the real checks (DriveSense account, online, DSM and ADAS alerts, Qwen camera
 * angle, device time, Hetu fleet vs TMS). The messages and the "check again" handling stay the same.
 */
import { ND_CHECKS, ND_MAX_TRIES, type NdCheck, type NdTestStatus } from "./nd.schema";
import { vehicleKey, type NdVehicle } from "./nd.source";

export const BOT_NAME = "ND Bot";

export type TestOutcome = { status: Exclude<NdTestStatus, "WAITING">; checks: NdCheck[]; result: string | null };

/** The dummy test on try `attempt` (1, 2, 3…). */
export function runDummyTest(vehicle: NdVehicle | undefined, attempt: number): TestOutcome {
  if (!vehicle) {
    const checks: NdCheck[] = ND_CHECKS.map((c) =>
      c.key === "ACCOUNT"
        ? { ...c, status: "FAIL", note: "This vehicle is not in the device list." }
        : { ...c, status: "WAIT" },
    );
    const result = "The vehicle is not in the device list. Fix: check the vehicle number, or ask the Core9 team to add it.";
    return { status: attempt >= ND_MAX_TRIES ? "ESCALATED" : "NOT_OK", checks, result };
  }
  const problem = vehicle.dummy;
  const fixed = !problem || (problem.fixedOnTry !== undefined && attempt >= problem.fixedOnTry);
  const checks: NdCheck[] = ND_CHECKS.map((c) =>
    !fixed && c.key === problem!.fails ? { ...c, status: "FAIL", note: problem!.reason } : { ...c, status: "OK" },
  );
  if (fixed) return { status: "OK", checks, result: null };
  const label = ND_CHECKS.find((c) => c.key === problem!.fails)!.label;
  return {
    status: attempt >= ND_MAX_TRIES ? "ESCALATED" : "NOT_OK",
    checks,
    result: `${label}: ${problem!.reason}. Fix: ${problem!.fix}`,
  };
}

/** What the bot says in the chat about a test. */
export function testReply(vehicleNo: string, outcome: TestOutcome, attempt: number): string {
  if (outcome.status === "OK") return `${vehicleNo}: Testing OK ✔ All ${ND_CHECKS.length} checks passed. The vehicle can start its trip.`;
  if (outcome.status === "ESCALATED")
    return `${vehicleNo}: Escalated ✖ still failing after ${ND_MAX_TRIES} tries. ${outcome.result ?? ""} The Core9 ND team will call the site.`.trim();
  return `${vehicleNo}: Not OK ✖ (try ${attempt} of ${ND_MAX_TRIES}). ${outcome.result ?? ""} Then send "check again" or "dobara".`;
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
