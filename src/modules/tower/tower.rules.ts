import { z } from "zod";

/**
 * Control tower rules, with no database or network so they can be tested on their own. The 48 hours come from the
 * Power BI reports (their field is called Last48Active). Severity and points are Core9's proposal.
 */
export const TOWER_HOURS = 48;
export const SCORE_DAYS = 30;
const LIMIT = TOWER_HOURS * 3_600_000;

export type Severity = "HIGH" | "MEDIUM" | "LOW";
export const SEVERITY: Record<Severity, { label: string; points: number }> = {
  HIGH: { label: "High", points: 5 },
  MEDIUM: { label: "Medium", points: 2 },
  LOW: { label: "Low", points: 1 },
};

/** The driving alerts, by DriveSense alarm type. */
export const SAFETY_TYPES: Record<string, { label: string; severity: Severity }> = {
  fatigueDriving: { label: "Driver drowsy", severity: "HIGH" },
  makeCalls: { label: "Phone use", severity: "HIGH" },
  forwardCollision: { label: "Forward collision warning", severity: "HIGH" },
  pedestrianCollision: { label: "Pedestrian collision warning", severity: "HIGH" },
  distractedDriving: { label: "Distracted driving", severity: "MEDIUM" },
  notWearingSeatBeltAlarm: { label: "No seat belt", severity: "MEDIUM" },
  carIsTooClose: { label: "Following too close", severity: "MEDIUM" },
  smoke: { label: "Smoking", severity: "LOW" },
  laneDeparture: { label: "Lane departure", severity: "LOW" },
};
export const SAFETY_KEYS = Object.keys(SAFETY_TYPES);
export const typesOf = (severity: Severity) => SAFETY_KEYS.filter((k) => SAFETY_TYPES[k].severity === severity);
/** The serious alerts that are about the driver, not about the road. */
export const DRIVER_KEYS = ["fatigueDriving", "makeCalls"];
/** Serious alerts a day over the scored days. Above NOISY_DAY the camera setting is the likelier cause than the driving. Core9's proposal. */
export const NOISY_DAY = 50;
export const DRIVER_DAY = 10;
export const CAMERA_TYPE = "probeOcclusionAlarm";

/**
 * What the device says about itself, by DriveSense alarm type. `min`: from this many in the last 48 hours it is a
 * fault and not a one-off. The limits are those of the control tower reports.
 */
export const FAULT_TYPES: Record<string, { label: string; min: number; todo: string }> = {
  memoryFailure: { label: "Memory card failing", min: 5, todo: "Change the memory card" },
  videoSignalLoss: { label: "No video from a camera", min: 20, todo: "Check the camera cable" },
  gnssCutOffAlarm: { label: "GPS antenna cut", min: 10, todo: "Check the GPS antenna" },
  gnssShortCircuitAlarm: { label: "GPS antenna short circuit", min: 1, todo: "Check the GPS antenna" },
  gnssFailureAlarm: { label: "GPS failed", min: 1, todo: "Check the GPS" },
  terminalFailureAlarm: { label: "Device failed", min: 1, todo: "Check the device" },
};
export const FAULT_KEYS = Object.keys(FAULT_TYPES);
export type Fault = { type: string; label: string; todo: string; count: number };
/** The faults of a vehicle from how often each alarm came, the one furthest over its limit first. */
export const faultsOf = (counts: { type: string; count: number }[]): Fault[] =>
  counts
    .filter((c) => FAULT_TYPES[c.type] && c.count >= FAULT_TYPES[c.type].min)
    .sort((a, b) => b.count / FAULT_TYPES[b.type].min - a.count / FAULT_TYPES[a.type].min)
    .map((c) => ({ type: c.type, label: FAULT_TYPES[c.type].label, todo: FAULT_TYPES[c.type].todo, count: c.count }));

export type HealthState = "WORKING" | "SILENT" | "OFFLINE" | "NOT_FOUND" | "WAITING" | "OUT";
export type HealthRow = {
  found: boolean;
  lastSeenAt: Date | null;
  lastAlertAt: Date | null;
  checkedAt: Date | null;
  alertsReadAt: Date | null;
  outAt: Date | null;
};

/**
 * The state of a vehicle. Time is counted up to the newest reading, not up to now: when the readings stop, vehicles do
 * not all turn offline. "Not alerting" needs a successful reading of the alerts.
 */
export function healthOf(v: HealthRow | null | undefined): HealthState {
  if (v?.outAt) return "OUT";
  if (!v?.checkedAt) return "WAITING";
  if (!v.found) return "NOT_FOUND";
  const old = (at: Date | null, readAt: Date) => !at || readAt.getTime() - at.getTime() > LIMIT;
  if (old(v.lastSeenAt, v.checkedAt)) return "OFFLINE";
  return v.alertsReadAt && old(v.lastAlertAt, v.alertsReadAt) ? "SILENT" : "WORKING";
}

/** The offline vehicles by how long they have been away: each group is a different job. */
export const OFFLINE_AGES = [
  { key: "short", label: "2 to 10 days", todo: "Ask the transporter" },
  { key: "redo", label: "10 to 30 days", todo: "Plan a redo" },
  { key: "long", label: "Over 30 days", todo: "Check if the device should come out" },
  { key: "never", label: "Never online", todo: "Check the installation" },
] as const;
export type OfflineAge = (typeof OFFLINE_AGES)[number]["key"];

/** Counted up to the newest reading, as healthOf does. */
export function offlineAge(v: Pick<HealthRow, "lastSeenAt" | "checkedAt"> | null | undefined): OfflineAge {
  if (!v?.lastSeenAt || !v.checkedAt) return "never";
  const days = (v.checkedAt.getTime() - v.lastSeenAt.getTime()) / 86_400_000;
  return days > 30 ? "long" : days > 10 ? "redo" : "short";
}

export const HEALTH_TABS = [
  { key: "offline", label: "Offline" },
  { key: "silent", label: "Not alerting" },
  { key: "camera", label: "Camera blocked" },
  { key: "view", label: "Camera misaligned" },
  { key: "fault", label: "Device fault" },
  { key: "missing", label: "Not in DriveSense" },
  { key: "waiting", label: "Not read yet" },
  { key: "out", label: "Out of use" },
  { key: "working", label: "Working" },
  { key: "online", label: "Online" },
] as const;
export type HealthTab = (typeof HEALTH_TABS)[number]["key"];

/** Which list a vehicle is in. "nocover" (Safety) is every vehicle whose driving cannot be judged. */
export function inHealthTab(v: { state: HealthState; blocked: number; faults?: Fault[]; cameras?: unknown[] }, tab: HealthTab | "nocover"): boolean {
  switch (tab) {
    case "online":
      return v.state === "WORKING" || v.state === "SILENT";
    case "working":
      return v.state === "WORKING";
    case "offline":
      return v.state === "OFFLINE";
    case "silent":
      return v.state === "SILENT";
    case "camera":
      return v.blocked > 0;
    case "view":
      return !!v.cameras?.length;
    case "fault":
      return !!v.faults?.length;
    case "missing":
      return v.state === "NOT_FOUND";
    case "waiting":
      return v.state === "WAITING";
    case "out":
      return v.state === "OUT";
    case "nocover":
      return v.state === "OFFLINE" || v.state === "SILENT" || v.state === "NOT_FOUND" || v.blocked > 0;
  }
}

export const pointsOf =(type: string) => (SAFETY_TYPES[type] ? SEVERITY[SAFETY_TYPES[type].severity].points : 0);

export const CASE_STAGES = ["OPENED", "SENT", "REPLIED", "CLOSED"] as const;
export const CASE_STAGE_LABEL: Record<string, string> = {
  OPENED: "Opened",
  SENT: "Sent to transporter",
  REPLIED: "Transporter replied",
  CLOSED: "Closed",
};
export const OUTCOMES = ["COACHED", "DEVICE_FAULT", "NO_ACTION"] as const;
export const OUTCOME_LABEL: Record<string, string> = {
  COACHED: "Driver coached",
  DEVICE_FAULT: "Device fault",
  NO_ACTION: "No action needed",
};

const id = z.string().min(1).max(40);
const note = z.string().trim().max(500).optional();
export const reviewSchema = z.object({ id, status: z.enum(["VALID", "FALSE"]) });
export const outSchema = z.object({
  vehicleId: id,
  reason: z.string().trim().min(3, "Write why the vehicle is out of use.").max(200),
  until: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Choose a date.")
    .optional()
    .default(""),
});
export const openCaseSchema = z.object({ vehicleId: id, note });
export const moveCaseSchema = z
  .object({ id, stage: z.enum(["SENT", "REPLIED", "CLOSED"]), outcome: z.enum(OUTCOMES).optional(), note })
  .refine((v) => v.stage !== "CLOSED" || !!v.outcome, { path: ["outcome"], message: "Choose the outcome." });
