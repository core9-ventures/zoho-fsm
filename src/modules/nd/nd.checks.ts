import "server-only";
import { logger } from "@/lib/logger";
import type { TestOutcome } from "./nd.bot";
import { driveSenseAlerts, type DsAlertCount } from "./nd.drivesense";
import { ND_ALARM_TYPES, type NdCheck, type NdCheckSetting, type NdTestConfig } from "./nd.schema";

/**
 * The LIVE ND vehicle test (Bot 1 of the ND manual), run against the DriveSense APIs:
 *  - ACCOUNT  GET  Vehicle/GetVehicleDetailsWithPosition: the vehicle is on our DriveSense account with a device.
 *  - ONLINE   same call: the last position is at most N minutes old.
 *  - DSM/ADAS POST Alert/GetNDSafetyLedgerSummaryPagination and Alert/GetSafetyLedgerSummaryPagination (the ND and the
 *             main Safety Ledger): at least N alerts of the chosen types in the test window. DSM attachments: the newest
 *             alert from Alert/Get(ND)SafetyLedgerDetailsByAlarmTypeAndLicenseNum, then its photos/videos from
 *             Vehicle/Get(ND)AlertHandlingDetailByAlarmNo.
 *  - TIME     the device's last position time is not ahead of the real time by more than N minutes.
 *  - ANGLE, FLEET: DriveSense has no API for them yet, so they are left for the Core9 team to check by hand.
 * Only the checks turned on in the ND test settings run, in their order, with their names, limits and fix texts.
 */

const MANUAL_NOTE = "No DriveSense API yet: the Core9 team checks this by hand.";
/** Checks DriveSense has no API for: the bot leaves them to the Core9 team and they do not stop a pass. */
const MANUAL = new Set(["ANGLE", "FLEET"]);
const NOT_ON_DS_FIX = "Ask the Core9 team to add this vehicle number to DriveSense and link its device, then check again.";
const label = (type: string) => ND_ALARM_TYPES.find((a) => a.key === type)?.label ?? type;
const minutesAgo = (d: Date) => Math.round((Date.now() - d.getTime()) / 60_000);

export async function runLiveTest(
  vehicleNo: string,
  attempt: number,
  config: NdTestConfig,
  /** The device the trip names, to say which vehicle it is really on when DriveSense does not know `vehicleNo`. */
  deviceId?: string,
): Promise<TestOutcome> {
  const on = config.checks.filter((c) => c.enabled);
  const escalate = attempt >= config.maxTries;
  const since = new Date(Date.now() - config.windowMinutes * 60_000);

  let status: Awaited<ReturnType<typeof driveSenseAlerts.vehicleStatus>>;
  try {
    status = await driveSenseAlerts.vehicleStatus(vehicleNo);
  } catch (err) {
    logger.warn({ err }, "nd.test.drivesense_unreachable");
    return {
      status: "NOT_OK",
      checks: on.map((c) => ({ key: c.key, label: c.label, status: "WAIT", note: "DriveSense could not be reached." })),
      result: "DriveSense could not be reached, so the vehicle was not tested. Try again in a minute.",
    };
  }

  // Not on DriveSense under this number: find which vehicle the trip's device is on, to say what to correct.
  let notFound = `${vehicleNo} is not on DriveSense, so it cannot be tested`;
  let notFoundFix: string | null = null;
  if (!status && deviceId && deviceId !== "—") {
    const plate = await driveSenseAlerts.plateOfDevice(deviceId);
    if (plate && plate.toUpperCase() !== vehicleNo.toUpperCase()) {
      notFound = `Device ${deviceId} is on ${plate} in DriveSense, not on ${vehicleNo}`;
      notFoundFix = `Ask the Core9 team to correct the vehicle number: ${plate} in DriveSense or ${vehicleNo} in the trip, whichever is wrong. Then check again.`;
    } else if (plate === null) {
      notFound = `${vehicleNo} is not on DriveSense, and its device ${deviceId} is not linked to any vehicle there`;
    }
  }

  const checks: NdCheck[] = [];
  const failures: { check: NdCheckSetting; reason: string }[] = [];
  const fail = (c: NdCheckSetting, reason: string) => {
    checks.push({ key: c.key, label: c.label, status: "FAIL", note: reason, fix: c.fix?.trim() || "Ask the Core9 team." });
    failures.push({ check: c, reason });
  };
  const ok = (c: NdCheckSetting, note?: string) => checks.push({ key: c.key, label: c.label, status: "OK", note });

  for (const c of on) {
    const p = c.params;
    // A vehicle DriveSense does not know cannot pass: the first DriveSense check fails (the account check when it is
    // on), and the rest cannot be read.
    if (!status && !MANUAL.has(c.key)) {
      if (!failures.length)
        fail(
          { ...c, fix: notFoundFix ?? (c.key === "ACCOUNT" && c.fix?.trim() ? c.fix : NOT_ON_DS_FIX) },
          notFound,
        );
      else checks.push({ key: c.key, label: c.label, status: "WAIT", note: "Not checked: the vehicle is not on DriveSense." });
      continue;
    }
    try {
      switch (c.key) {
        case "ACCOUNT":
          if (!status) break; // handled above
          else if (!status.imei && !status.deviceNum) fail(c, "No device is linked to this vehicle in DriveSense");
          else ok(c, `Device ${status.imei ?? status.deviceNum}${status.companyName ? ` · ${status.companyName}` : ""}`);
          break;
        case "ONLINE": {
          const max = p.maxMinutesOffline ?? 10;
          if (!status?.lastPosition) fail(c, "DriveSense has no position from this vehicle");
          else if (minutesAgo(status.lastPosition) > max)
            fail(c, `Last position ${minutesAgo(status.lastPosition)} minutes ago (allowed ${max})`);
          else ok(c, `Last position ${Math.max(0, minutesAgo(status.lastPosition))} min ago`);
          break;
        }
        case "DSM":
        case "ADAS": {
          const types = p.alarmTypes ?? [];
          const need = p.minAlerts ?? 1;
          const counts: DsAlertCount[] = status ? await driveSenseAlerts.alertCounts(vehicleNo, types, since) : [];
          const total = counts.reduce((s, x) => s + x.count, 0);
          if (total < need) {
            fail(c, `${total} ${c.key} alert${total === 1 ? "" : "s"} in the last ${config.windowMinutes} minutes (need ${need})`);
            break;
          }
          const seen = counts.map((x) => `${label(x.alarmType)} ×${x.count}`).join(", ");
          const files = c.key === "DSM" ? (p.attachments ?? 0) : 0;
          if (files > 0) {
            const newest = await driveSenseAlerts.latestAlertFiles(vehicleNo, types, since);
            if (!newest || newest.files < files) {
              fail(c, `The newest alert has ${newest?.files ?? 0} of ${files} photos/videos`);
              break;
            }
          }
          ok(c, seen);
          break;
        }
        case "TIME": {
          const tolerance = p.toleranceMinutes ?? 5;
          if (!status?.lastPosition) {
            checks.push({ key: c.key, label: c.label, status: "WAIT", note: "No position yet to read the device time from." });
            break;
          }
          const ahead = Math.round((status.lastPosition.getTime() - Date.now()) / 60_000);
          if (ahead > tolerance) fail(c, `The device clock is ${ahead} minutes ahead (allowed ${tolerance})`);
          else ok(c);
          break;
        }
        default:
          checks.push({ key: c.key, label: c.label, status: "WAIT", note: MANUAL_NOTE });
      }
    } catch (err) {
      logger.warn({ err, check: c.key }, "nd.test.check_failed");
      checks.push({ key: c.key, label: c.label, status: "WAIT", note: "DriveSense did not answer for this check." });
    }
  }

  // A DriveSense check that could not be read is not a pass.
  const unread = checks.filter((c) => c.status === "WAIT" && !MANUAL.has(c.key));
  if (!failures.length && unread.length) {
    for (const c of unread) Object.assign(c, { status: "FAIL", fix: "Wait a minute, then check again." });
    return {
      status: escalate ? "ESCALATED" : "NOT_OK",
      checks,
      result: `${unread.map((c) => c.label).join(", ")}: DriveSense did not answer. Check again in a minute.`,
    };
  }
  if (!failures.length) return { status: "OK", checks, result: null };
  const result = failures.map((f) => `${f.check.label}: ${f.reason}. Fix: ${f.check.fix?.trim() || "ask the Core9 team"}`).join(" · ");
  return { status: escalate ? "ESCALATED" : "NOT_OK", checks, result };
}
