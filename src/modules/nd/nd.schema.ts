import { z } from "zod";
import { optionalText } from "@/lib/validation";
import { dateRangeFields } from "@/lib/date-range";
import type { NdCheckKey } from "./nd.source";

/** The vehicle test checks of the testing SOP, in order. */
export const ND_CHECKS: { key: NdCheckKey; label: string }[] = [
  { key: "ACCOUNT", label: "Device on the Nestlé account and on this vehicle" },
  { key: "ONLINE", label: "Vehicle online" },
  { key: "DSM", label: "DSM alert with 4 of 4 attachments" },
  { key: "ADAS", label: "Forward Collision (ADAS) alert" },
  { key: "ANGLE", label: "Cameras point the right way" },
];

export const ND_TEST_STATUSES = ["WAITING", "OK", "NOT_OK", "ESCALATED"] as const;
export type NdTestStatus = (typeof ND_TEST_STATUSES)[number];
export const ND_STATUS_LABEL: Record<NdTestStatus, string> = {
  WAITING: "Waiting",
  OK: "Testing OK",
  NOT_OK: "Not OK",
  ESCALATED: "Escalated",
};

/** After this many failed tries a test is escalated to the Core9 team (default; Admin can change it). */
export const ND_MAX_TRIES = 3;
/** After a failed test the bot checks again by itself this many times, this many seconds apart (defaults). */
export const ND_AUTO_RETRIES = 3;
export const ND_AUTO_RETRY_SECONDS = 60;
/** Post every automatic check in the chat (default); off: only a pass or the last check. */
export const ND_AUTO_RETRY_MESSAGES = true;

// ---------------------------------------------------------------------------------------------------------------
// ND test settings: which checks run, their names, their limits and the fix the bot tells the gate. Admin edits
// them on /nd/settings; without saved settings the defaults below apply.
// ---------------------------------------------------------------------------------------------------------------

/** DriveSense alarm types (the names its alert APIs use), with a plain label. */
export const ND_ALARM_TYPES = [
  { key: "fatigueDriving", label: "Fatigue", group: "DSM" },
  { key: "distractedDriving", label: "Distracted driving", group: "DSM" },
  { key: "makeCalls", label: "Phone call", group: "DSM" },
  { key: "smoke", label: "Smoking", group: "DSM" },
  { key: "notWearingSeatBeltAlarm", label: "No seat belt", group: "DSM" },
  { key: "driverAnomaly", label: "Driver anomaly", group: "DSM" },
  { key: "probeOcclusionAlarm", label: "Probe occlusion", group: "DSM" },
  { key: "forwardCollision", label: "Forward collision", group: "ADAS" },
  { key: "carIsTooClose", label: "Too close to the car ahead", group: "ADAS" },
  { key: "laneDeparture", label: "Lane departure", group: "ADAS" },
  { key: "pedestrianCollision", label: "Pedestrian collision", group: "ADAS" },
] as const;
export type NdAlarmType = (typeof ND_ALARM_TYPES)[number]["key"];
const ALARM_KEYS = ND_ALARM_TYPES.map((a) => a.key) as [NdAlarmType, ...NdAlarmType[]];

/** The alert types the Tamper watch page counts as tampering (fixed: not part of the ND test settings). */
export const ND_TAMPER_TYPES: NdAlarmType[] = ["probeOcclusionAlarm", "driverAnomaly"];

export const ND_CHECK_KEYS = ["ACCOUNT", "ONLINE", "DSM", "ADAS", "ANGLE"] as const satisfies readonly NdCheckKey[];

/** The limits a check can have. Every field is optional; each check uses only its own (see ND_CHECK_FIELDS). */
export const ndCheckParamsSchema = z.object({
  account: z.string().trim().max(80).optional(),
  maxMinutesOffline: z.coerce.number().int().min(1).max(1440).optional(),
  alarmTypes: z.array(z.enum(ALARM_KEYS)).max(ALARM_KEYS.length).optional(),
  minAlerts: z.coerce.number().int().min(1).max(50).optional(),
  attachments: z.coerce.number().int().min(0).max(10).optional(),
});
export type NdCheckParams = z.infer<typeof ndCheckParamsSchema>;

/** The editable fields of each check, for the settings page. */
export type NdCheckField =
  | { name: "account"; label: string; kind: "text"; hint: string }
  | { name: "maxMinutesOffline" | "minAlerts" | "attachments"; label: string; kind: "number"; min: number; max: number; unit: string; hint: string }
  | { name: "alarmTypes"; label: string; kind: "alarms"; hint: string };

export const ND_CHECK_FIELDS: Record<NdCheckKey, NdCheckField[]> = {
  ACCOUNT: [{ name: "account", label: "DriveSense account", kind: "text", hint: "The device must be on this account and linked to the vehicle." }],
  ONLINE: [
    { name: "maxMinutesOffline", label: "Last position at most", kind: "number", min: 1, max: 1440, unit: "minutes old", hint: "Older than this counts as offline." },
  ],
  DSM: [
    { name: "alarmTypes", label: "Alert types that count", kind: "alarms", hint: "Any one of these during the test passes." },
    { name: "minAlerts", label: "At least", kind: "number", min: 1, max: 50, unit: "alerts", hint: "" },
    { name: "attachments", label: "Each alert has", kind: "number", min: 0, max: 10, unit: "photos/videos", hint: "0 = attachments not checked." },
  ],
  ADAS: [
    { name: "alarmTypes", label: "Alert types that count", kind: "alarms", hint: "Any one of these during the test passes." },
    { name: "minAlerts", label: "At least", kind: "number", min: 1, max: 50, unit: "alerts", hint: "" },
  ],
  ANGLE: [],
};

/** Where each check gets its data once it is connected (shown on the settings page). */
export const ND_CHECK_SOURCE: Record<NdCheckKey, string> = {
  ACCOUNT: "DriveSense · Vehicle/GetVehicleDetailsWithPosition",
  ONLINE: "DriveSense · Vehicle/GetVehicleDetailsWithPosition",
  DSM: "Hetu · alarm lists + file list when set up; otherwise DriveSense · Alert/GetNDSafetyLedgerSummaryPagination + alert details",
  ADAS: "Hetu · alarm lists when set up; otherwise DriveSense · Alert/GetNDSafetyLedgerSummaryPagination",
  ANGLE: "No API yet (camera photo check)",
};

export const ndCheckSettingSchema = z.object({
  key: z.enum(ND_CHECK_KEYS),
  label: z.string().trim().min(1, "Give the check a name.").max(120),
  enabled: z.boolean(),
  /** What the bot tells the gate when this check fails. */
  fix: z.string().trim().max(300).optional().default(""),
  params: ndCheckParamsSchema.default({}),
});
export type NdCheckSetting = z.infer<typeof ndCheckSettingSchema>;

export const ndTestConfigSchema = z
  .object({
    maxTries: z.coerce.number().int().min(1, "At least 1 try.").max(10, "At most 10 tries."),
    windowMinutes: z.coerce.number().int().min(5, "At least 5 minutes.").max(1440, "At most 24 hours."),
    autoRetries: z.coerce.number().int().min(0, "0 turns automatic checks off.").max(10, "At most 10 automatic checks."),
    autoRetrySeconds: z.coerce.number().int().min(10, "At least 10 seconds.").max(1800, "At most 30 minutes."),
    autoRetryMessages: z.boolean(),
    checks: z.array(ndCheckSettingSchema).length(ND_CHECK_KEYS.length),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.checks.map((c) => c.key)).size !== ND_CHECK_KEYS.length)
      ctx.addIssue({ code: "custom", path: ["checks"], message: "Each check must appear once." });
    if (!v.checks.some((c) => c.enabled)) ctx.addIssue({ code: "custom", path: ["checks"], message: "Turn on at least one check." });
    v.checks.forEach((c, i) => {
      if (c.enabled && (c.key === "DSM" || c.key === "ADAS") && !c.params.alarmTypes?.length)
        ctx.addIssue({ code: "custom", path: ["checks", i, "params", "alarmTypes"], message: `${c.label}: choose at least one alert type.` });
    });
  });
export type NdTestConfig = z.infer<typeof ndTestConfigSchema>;

export const ND_DEFAULT_CONFIG: NdTestConfig = {
  maxTries: ND_MAX_TRIES,
  windowMinutes: 60,
  autoRetries: ND_AUTO_RETRIES,
  autoRetrySeconds: ND_AUTO_RETRY_SECONDS,
  autoRetryMessages: ND_AUTO_RETRY_MESSAGES,
  checks: [
    { key: "ACCOUNT", label: "Device on the Nestlé account and on this vehicle", enabled: true, fix: "Ask the Core9 team to add the device to the account and link it to this vehicle.", params: { account: "Nestlé" } },
    { key: "ONLINE", label: "Vehicle online", enabled: true, fix: "Switch the ignition on, check the device power and SIM, then wait 5 minutes.", params: { maxMinutesOffline: 10 } },
    { key: "DSM", label: "DSM alert with 4 of 4 attachments", enabled: true, fix: "Ask the driver to make a test DSM alert (for example close the eyes for 3 seconds) and wait for the videos.", params: { alarmTypes: ["fatigueDriving", "distractedDriving", "makeCalls", "smoke", "notWearingSeatBeltAlarm", "driverAnomaly"], minAlerts: 1, attachments: 4 } },
    { key: "ADAS", label: "Forward Collision (ADAS) alert", enabled: true, fix: "Drive towards a vehicle or wall slowly to make a Forward Collision alert.", params: { alarmTypes: ["forwardCollision"], minAlerts: 1 } },
    { key: "ANGLE", label: "Cameras point the right way", enabled: true, fix: "Adjust the DSM camera to face the driver and the ADAS camera to face the road.", params: {} },
  ],
};

/**
 * A saved config made whole: every check once (a check added in a later version gets its default, at the end), with
 * the defaults filling in what was never saved.
 */
export function completeConfig(
  saved: {
    maxTries?: number;
    windowMinutes?: number;
    autoRetries?: number;
    autoRetrySeconds?: number;
    autoRetryMessages?: boolean;
    checks?: unknown;
  } | null,
): NdTestConfig {
  if (!saved) return ND_DEFAULT_CONFIG;
  const list = Array.isArray(saved.checks) ? (saved.checks as Partial<NdCheckSetting>[]) : [];
  const seen = new Set<string>();
  const checks: NdCheckSetting[] = [];
  for (const c of list) {
    const base = ND_DEFAULT_CONFIG.checks.find((d) => d.key === c?.key);
    if (!base || seen.has(base.key)) continue;
    seen.add(base.key);
    checks.push({
      key: base.key,
      label: typeof c.label === "string" && c.label.trim() ? c.label : base.label,
      enabled: typeof c.enabled === "boolean" ? c.enabled : base.enabled,
      fix: typeof c.fix === "string" ? c.fix : base.fix,
      params: { ...base.params, ...(c.params && typeof c.params === "object" ? c.params : {}) },
    });
  }
  for (const d of ND_DEFAULT_CONFIG.checks) if (!seen.has(d.key)) checks.push(d);
  return {
    maxTries: saved.maxTries ?? ND_MAX_TRIES,
    windowMinutes: saved.windowMinutes ?? 60,
    autoRetries: saved.autoRetries ?? ND_AUTO_RETRIES,
    autoRetrySeconds: saved.autoRetrySeconds ?? ND_AUTO_RETRY_SECONDS,
    autoRetryMessages: saved.autoRetryMessages ?? ND_AUTO_RETRY_MESSAGES,
    checks,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Tamper watch: vehicles on a trip in progress and their tamper alerts since the trip started (page /nd/tamper).
// Times are Pakistan time as DriveSense gives them: "YYYY-MM-DD HH:mm:ss".
// ---------------------------------------------------------------------------------------------------------------

export type NdTamperAlert = {
  alarmNo: string;
  vehicleNo: string;
  alarmType: string;
  /** Plain name of the alert type. */
  name: string;
  at: string;
  /** The Core9 team marked this alert as tampering in DriveSense. */
  markedTampered: boolean;
  location: string | null;
};

export type NdRunningTrip = {
  vehicleNo: string;
  site: string;
  transporter: string;
  deviceId: string;
  poNo: string | null;
  /** When the trip went In Progress (or was dispatched), Pakistan time. */
  startedAt: string | null;
  alerts: NdTamperAlert[];
};

export type NdTamperWatch = {
  trips: NdRunningTrip[];
  /** Set when DriveSense could not be read: the trips may be missing or show no alerts. */
  error: string | null;
};

// ---------------------------------------------------------------------------------------------------------------
// Silent trips (Tamper watch, "Silent" tab): a vehicle on a trip in progress for hours with no alert of any kind
// usually has a broken, covered or unplugged camera (the "Non-Alerting audit" of the ND SOP). Fixed here, not part of
// the ND test settings.
// ---------------------------------------------------------------------------------------------------------------

/** The choices for "no alert for at least … hours"; the first default is ND_SILENT_DEFAULT_HOURS. */
export const ND_SILENT_HOURS = [2, 4, 6, 8, 12] as const;
export const ND_SILENT_DEFAULT_HOURS = 4;
/** Every DSM and ADAS alert type counts: any alert shows the cameras work. */
export const ND_SILENT_TYPES: NdAlarmType[] = ND_ALARM_TYPES.map((a) => a.key);
/** A last position older than this counts as offline (an Offline watch case, not a silent one). */
export const ND_SILENT_ONLINE_MINUTES = 30;

export type NdSilentTrip = Omit<NdRunningTrip, "alerts"> & {
  /** Hours since the trip started. */
  hoursRunning: number;
  /** The newest alert before this trip (in the last 3 days), Pakistan time; null when none. */
  lastAlertAt: string | null;
  /** When the device last sent a position (ISO); null when never or unknown. */
  lastPositionAt: string | null;
  /** null when DriveSense did not say. */
  online: boolean | null;
  /** The newest ND test of this vehicle from 2 days before the trip until it started; null when there was none. */
  test: { entryId: string; status: NdTestStatus; at: string } | null;
};

export type NdSilentWatch = {
  hours: number;
  /** Online, on the road at least `hours`, and no alert since the trip started. */
  silent: NdSilentTrip[];
  /** Also no alert, but offline: an Offline watch case. */
  offline: NdSilentTrip[];
  /** Trips on the road at least `hours` that were checked. */
  checked: number;
  error: string | null;
};

/** The plain name of a DriveSense alert type. */
export const alarmLabel = (type: string, fallback?: string | null) =>
  ND_ALARM_TYPES.find((a) => a.key === type)?.label ?? (fallback?.trim() || type);

export type NdCheck = { key: NdCheckKey; label: string; status: "OK" | "FAIL" | "WAIT"; note?: string; fix?: string };

/** The file slots of an entry: the Bilty photo, a second file, and the iVehicle screenshot that started a photo test. */
export const ND_ENTRY_FILES = {
  BILTY: "Bilty photo",
  OTHER: "Second file (driver or vehicle photo)",
  IVEHICLE: "iVehicle screenshot",
} as const;

/** The note on an entry started by an iVehicle screenshot in the chat (its test: the four ticks, then DSM only). */
export const ND_IVEHICLE_NOTE = "From the iVehicle screenshot";
export type NdEntrySlot = keyof typeof ND_ENTRY_FILES;

export const ND_ENTITY = { ENTRY: "ND_ENTRY", MESSAGE: "ND_MESSAGE" } as const;

export type NdAuthorKind = "GATE" | "TEAM" | "BOT";

export const createNdEntrySchema = z.object({
  site: z.string().trim().min(1, "Choose the plant.").max(20),
  vehicleNo: z.string().trim().min(1, "Choose the vehicle.").max(30),
  note: optionalText(500).optional(),
});
export type CreateNdEntryInput = z.infer<typeof createNdEntrySchema>;

export const ndMessageSchema = z.object({
  site: z.string().trim().min(1, "Choose the plant.").max(20),
  body: z.string().trim().max(2000, "A message can be at most 2,000 characters.").default(""),
  /** The message this one answers (Reply). */
  replyToId: z.string().trim().max(40).optional().catch(undefined),
});
export type NdMessageInput = z.infer<typeof ndMessageSchema>;

/** How long after sending a user may still delete their own message (Admin can delete any time). */
export const ND_DELETE_MINUTES = 60;

/** The messages a user has now seen on screen (Info and the blue ticks). */
export const ndReadSchema = z.object({
  site: z.string().trim().min(1).max(20),
  ids: z.array(z.string().trim().min(1).max(40)).max(200),
});

export const ndEntryListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).catch(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  search: z.string().trim().max(100).optional().catch(undefined),
  site: z.string().trim().max(20).optional().catch(undefined),
  status: z.enum(ND_TEST_STATUSES).optional().catch(undefined),
  ...dateRangeFields,
});
export type NdEntryListQuery = z.infer<typeof ndEntryListQuerySchema>;

export type NdFile = { id: string; fileName: string; contentType: string | null; kind: string; slot: string | null };

export type NdEntryDto = {
  id: string;
  site: string;
  siteName: string;
  vehicleNo: string;
  transporter: string | null;
  deviceId: string | null;
  note: string | null;
  testStatus: NdTestStatus;
  checks: NdCheck[];
  result: string | null;
  attempts: number;
  testedAt: string | null;
  createdAt: string;
  files: NdFile[];
};

export type NdMessageDto = {
  id: string;
  site: string;
  authorKind: NdAuthorKind;
  authorName: string;
  body: string;
  entryId: string | null;
  createdAt: string;
  file: NdFile | null;
  mine: boolean;
  /** The message this one answers: who wrote it and a short piece of it. */
  replyTo: { id: string; authorName: string; body: string; fileKind: string | null; fileId: string | null; deleted: boolean } | null;
  /** Deleted for everyone. Others then get no text or file; Admin still gets both. */
  deleted: boolean;
  deletedByName: string | null;
  /** How many people (other than the sender) have read it. */
  readCount: number;
};

/** A message's state for a chat already on screen: deleted since, and how many have read it. */
export type NdMessageState = { id: string; deleted: boolean; deletedByName: string | null; readCount: number };

export type NdMessageInfo = {
  id: string;
  authorName: string;
  createdAt: string;
  readBy: { name: string; readAt: string }[];
  deleted: { by: string | null; at: string } | null;
};
