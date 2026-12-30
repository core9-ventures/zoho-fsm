import { z } from "zod";
import { pagedQuerySchema } from "@/lib/pagination";
import { idParam, latitudeText, longitudeText, optionalText, requiredText } from "@/lib/validation";
import type { MediaDto } from "@/modules/work-orders/work-orders.schema";
import { dateRangeFields } from "@/lib/date-range";

/**
 * The device models first offered to a company ("Device model" on the forms). The office changes the list on the Device
 * stock page, so these are only the starting values; a record keeps whatever text it was saved with.
 */
export const DEVICE_TYPES = ["DMS camera", "GPS tracker", "Dashcam", "Temperature sensor kit", "Megatech Device"] as const;

/** The two device types ("Device type" on the forms) first offered to a company; the office can edit the list. */
export const DEVICE_BRANDS = ["Core9", "Others", "Megatech"] as const;

/**
 * What a Removal record starts with: the company whose name contains "Magnum" and the Megatech device. The forms
 * fill these in when the technician picks Removal; the technician can still change them.
 */
export const REMOVAL_DEFAULTS = { companyMatch: "magnum", deviceModel: "Megatech Device", deviceType: "Megatech" } as const;
/** The device type chosen when nothing else is (also what an older phone app, that sends none, means). */
export const DEFAULT_DEVICE_BRAND = "Core9";

/** What the technician did on the vehicle. New installation is the default; the three share one form. */
export const INSTALLATION_KINDS = ["INSTALLATION", "UNINSTALLATION", "TAMPERING", "REMOVAL"] as const;
export type InstallationKind = (typeof INSTALLATION_KINDS)[number];
export const KIND_LABEL: Record<InstallationKind, string> = {
  INSTALLATION: "New installation",
  UNINSTALLATION: "Uninstallation",
  TAMPERING: "Tampering",
  REMOVAL: "Removal",
};
/** Read a kind from text (a URL or an old saved copy); anything unknown is a new installation. */
export const kindOf = (v: unknown): InstallationKind =>
  (INSTALLATION_KINDS as readonly string[]).includes(String(v)) ? (v as InstallationKind) : "INSTALLATION";

/** An uninstallation and a removal both take the device off the vehicle (and back into stock). */
export const takesDeviceOff = (v: unknown) => kindOf(v) === "UNINSTALLATION" || kindOf(v) === "REMOVAL";

/** The service checklist of a new installation; every item is ticked by default on the form. */
export const INSTALLATION_CHECKLIST = [
  "Verify Camera Angles",
  "Memory Card",
  "Sim",
  "Network Connection",
  "GPS Connection",
  "Wire Piping",
  "DSM Wire Check",
  "Power Wire Check",
  "Configuration",
  "Change Sim",
  "Check Back Camera",
  "Temperature Sensor",
  "Probe",
  "Seal All Connections",
] as const;

/**
 * The labeled photos of an installation come in two parts: taken before the work and after it. Each label holds
 * one photo (taking it again replaces it). The keys of the first seven are older than the split, so records and
 * phones from before it keep working: FRONT, CABIN_1 and METER_1 are the "before" photos.
 */
export const INSTALLATION_BEFORE_SLOTS = [
  { key: "FRONT", label: "Front" },
  { key: "CABIN_1", label: "Cabin" },
  { key: "METER_1", label: "Meter" },
] as const;

export const INSTALLATION_AFTER_SLOTS = [
  { key: "FRONT_2", label: "Front" },
  { key: "CONNECTION", label: "Connection" },
  { key: "VEHICLE_MAIN", label: "I Vehicle Main" },
  { key: "VEHICLE_ADAS", label: "I Vehicle ADAS" },
  { key: "VEHICLE_DSM", label: "I Vehicle DSM" },
  { key: "CABIN_2", label: "Cabin" },
  { key: "METER_2", label: "Meter" },
  { key: "DELIVERY_CHALLAN", label: "Delivery Challan" },
] as const;

export const INSTALLATION_SLOTS = [...INSTALLATION_BEFORE_SLOTS, ...INSTALLATION_AFTER_SLOTS] as const;

/**
 * "Other photos" of each part. They are stored with these markers in the slot column, and unlike a label they
 * hold many photos. A photo with no slot at all (made before the split, or by an older app) counts as "after".
 */
export const OTHER_BEFORE_SLOT = "OTHER_BEFORE";
export const OTHER_AFTER_SLOT = "OTHER_AFTER";
export const isOtherSlot = (key: string | null | undefined) => key === OTHER_BEFORE_SLOT || key === OTHER_AFTER_SLOT;

/**
 * Each part has one video. The "after" video is stored with no slot (as before the split, so older records and
 * phones keep it there); the "before" video carries this marker.
 */
export const VIDEO_BEFORE_SLOT = "VIDEO_BEFORE";
export const isVideoSlot = (key: string | null | undefined) => key === VIDEO_BEFORE_SLOT;

/** One part of the photo area: its labels, the marker of its other photos, and the slot of its video (null = after). */
export type InstallationPart = {
  key: "BEFORE" | "AFTER";
  title: string;
  slots: readonly { key: string; label: string }[];
  otherSlot: string;
  video: true;
  videoSlot: string | null;
};

/** The two parts of the photo area, in the order they are shown. Each has its own video. */
export const INSTALLATION_PARTS: readonly InstallationPart[] = [
  { key: "BEFORE", title: "Before installation", slots: INSTALLATION_BEFORE_SLOTS, otherSlot: OTHER_BEFORE_SLOT, video: true, videoSlot: VIDEO_BEFORE_SLOT },
  { key: "AFTER", title: "After installation", slots: INSTALLATION_AFTER_SLOTS, otherSlot: OTHER_AFTER_SLOT, video: true, videoSlot: null },
];

/** A removal takes no photos of the fitted devices on the vehicle. */
export const REMOVAL_HIDDEN_SLOTS: readonly string[] = ["VEHICLE_MAIN", "VEHICLE_ADAS", "VEHICLE_DSM"];

/** The removal photo the office can hide in Company settings. */
export const CONNECTION_SLOT = "CONNECTION";

/**
 * The parts to show for a record type: a removal leaves out the I Vehicle Main, ADAS and DSM photos, and the
 * Connection photo too when the office hides it (Company settings).
 */
export const installationParts = (
  kind: string | null | undefined,
  hideConnectionPhoto = false,
): readonly InstallationPart[] =>
  kind === "REMOVAL"
    ? INSTALLATION_PARTS.map((p) => ({
        ...p,
        slots: p.slots.filter(
          (s) => !REMOVAL_HIDDEN_SLOTS.includes(s.key) && !(hideConnectionPhoto && s.key === CONNECTION_SLOT),
        ),
      }))
    : INSTALLATION_PARTS;

/** A label for lists that show every photo together: "Before: Front", "After: Front". */
export const installationSlotLabel = (key: string): string => {
  const before = INSTALLATION_BEFORE_SLOTS.find((s) => s.key === key);
  if (before) return `Before: ${before.label}`;
  const after = INSTALLATION_AFTER_SLOTS.find((s) => s.key === key);
  if (after) return `After: ${after.label}`;
  const temp = INSTALLATION_TEMP_SLOTS.find((s) => s.key === key);
  if (temp) return temp.label;
  if (key === OTHER_BEFORE_SLOT) return "Before: Other photo";
  if (key === OTHER_AFTER_SLOT) return "After: Other photo";
  if (key === VIDEO_BEFORE_SLOT) return "Before: Video";
  return key;
};

/** Two more labels when a temperature sensor is installed. */
export const INSTALLATION_TEMP_SLOTS = [
  { key: "TEMP_PROBE", label: "Temp Probe Photo" },
  { key: "TEMP_SENSOR", label: "Temp Sensor Photo" },
] as const;

/** The labels to show: the standard ones, plus the temperature pair when a sensor is installed. */
export const installationSlots = (hasTempSensor: boolean) => [
  ...INSTALLATION_SLOTS,
  ...(hasTempSensor ? INSTALLATION_TEMP_SLOTS : []),
];

export const isInstallationSlot = (key: string) =>
  [...INSTALLATION_SLOTS, ...INSTALLATION_TEMP_SLOTS].some((s) => s.key === key);

/** The message when a technician completes a record without the client's approval. */
export const CLIENT_APPROVAL_REQUIRED = "Enter the name of the client's person who approved the work.";
export const CITY_REQUIRED = "Select the city.";

/** The one optional video of an installation is at most this long. */
export const INSTALLATION_VIDEO_SECONDS = 30;

/**
 * An installation is COMPLETED, ON_HOLD while the technician has not finished it, or IN_APPROVAL: the office had put it
 * on hold, the technician completed it again, and the office has not confirmed it yet.
 */
export const INSTALLATION_STATUSES = ["COMPLETED", "ON_HOLD", "IN_APPROVAL"] as const;
export type InstallationStatus = (typeof INSTALLATION_STATUSES)[number];
export const STATUS_LABEL: Record<InstallationStatus, string> = {
  COMPLETED: "Completed",
  ON_HOLD: "On hold",
  IN_APPROVAL: "Waiting for approval",
};
/** What a record becomes when the technician completes it: only one the office had put on hold needs the office again. */
export const statusAfterTechnician = (holdBy: string | null | undefined): InstallationStatus =>
  holdBy ? "IN_APPROVAL" : "COMPLETED";

const TECHNICIAN_SAYS = "\nTechnician: ";
/** The office's reason stays on the record when the technician saves it on hold again; their newest reason is added. */
export const holdReasonWith = (office: string | null | undefined, technician: string) =>
  `${(office ?? "").split(TECHNICIAN_SAYS)[0]}${TECHNICIAN_SAYS}${technician}`;

/** SIM number (phone number or the longer SIM card serial): optional; when given, digits with spaces, + - ( ) allowed and 10 to 25 digits in all. */
export const simNumber = optionalText(30)
  .regex(/^[0-9+\-\s()]*$/, "Use digits, spaces, + and - only.")
  .refine((s) => s === "" || (s.replace(/\D/g, "").length >= 10 && s.replace(/\D/g, "").length <= 25), {
    message: "A SIM number has 10 to 25 digits.",
  });

/** IMEI of the device: optional; when given, exactly 15 digits. */
export const imeiNumber = optionalText(20).refine((s) => s === "" || /^\d{15}$/.test(s), {
  message: "An IMEI has exactly 15 digits.",
}).default("");

/** The phone's position when the form is saved (from the browser's location, not typed). */
export const fillLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000),
});
export type FillLocation = z.infer<typeof fillLocationSchema>;

/**
 * The values of the form as the phone last knew them (what the technician started from). When it is sent with a
 * change, the server keeps any field the technician did not touch as the office has it now, instead of writing the
 * technician's old copy over the office's fix. See `mergeWithServer`.
 */
export const installationBaseSchema = z
  .object({
    customerId: z.string(),
    vehicleNo: z.string(),
    deviceId: z.string(),
    simNo: z.string(),
    imei: z.string(),
    installDate: z.string(),
    location: z.string(),
    latitude: z.string(),
    longitude: z.string(),
    deviceType: z.string(),
    deviceBrand: z.string(),
    kind: z.string(),
    hasTempSensor: z.boolean(),
    checklist: z.array(z.string()),
    notes: z.string(),
    clientApprovedBy: z.string(),
    city: z.string(),
  })
  .partial();
export type InstallationBase = z.infer<typeof installationBaseSchema>;

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-04.")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "Enter a real date.");

/** A text field that may stay empty (a removal or tampering record does not know it yet). */
const looseCompany = z.union([z.literal(""), idParam]);
/** A device model: any text the office list offers (or an older record holds), so the list can change. */
const looseDevice = z.string().trim().max(60);
/** The device type (Core9 / Others / ...): optional, Core9 when empty. */
const looseBrand = z.string().trim().max(60).optional();

/**
 * A new installation needs every field. An uninstallation or a tampering needs only the vehicle number and the
 * Device ID: the technician often does not know the SIM number, company or device type at that moment.
 */
const createFields = z.object({
  customerId: looseCompany,
  vehicleNo: requiredText(30, "Vehicle number"),
  deviceId: requiredText(60, "Device ID"),
  /** Phone number of the SIM; required for a new installation only. */
  simNo: simNumber,
  /** IMEI of the device; required for a new installation only. */
  imei: imeiNumber,
  installDate: day,
  location: z.string().trim().max(200),
  latitude: latitudeText,
  longitude: longitudeText,
  deviceType: looseDevice,
  deviceBrand: looseBrand,
  /** New installation (default), uninstallation, removal or tampering. */
  kind: z.enum(INSTALLATION_KINDS).default("INSTALLATION"),
  hasTempSensor: z.boolean(),
  checklist: z.array(z.enum(INSTALLATION_CHECKLIST)).max(INSTALLATION_CHECKLIST.length),
  notes: optionalText(2000),
  /** Name of the client's person (POC) who approved the work; required when a technician completes (checked in the service). An older phone app does not send it. */
  clientApprovedBy: optionalText(100).optional(),
  /** The city of the job, from the office-edited City list; required when a technician completes (checked in the service). */
  city: optionalText(60).optional(),
  /** Where the technician was when saving; required for a technician (checked in the service). */
  fill: fillLocationSchema.nullish(),
  /** What the phone started from, so changes made by the office in the meantime are kept (technician app only). */
  base: installationBaseSchema.nullish(),
});

export const createInstallationSchema = createFields
  .superRefine((v, ctx) => {
    if (v.kind !== "INSTALLATION") return;
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    };
    need(v.customerId !== "", "customerId", "Choose a company.");
    need(v.simNo !== "", "simNo", "Enter the SIM number.");
    need(v.imei !== "", "imei", "Enter the IMEI number.");
    need(v.location !== "", "location", "Location is required.");
    need(v.deviceType !== "", "deviceType", "Choose the device type.");
  })
  .refine((v) => (v.latitude === "") === (v.longitude === ""), {
    message: "Give both latitude and longitude, or neither.",
    path: ["latitude"],
  });
export type InstallationInput = z.infer<typeof createInstallationSchema>;

/**
 * Put on hold: the same fields, but nothing is required (a technician can pause a half-filled form).
 * Everything is checked again when the record is completed.
 */
export const holdInstallationSchema = z
  .object({
    customerId: z.union([z.literal(""), idParam]),
    vehicleNo: z.string().trim().max(30),
    deviceId: z.string().trim().max(60),
    simNo: simNumber,
    imei: imeiNumber,
    installDate: day,
    location: z.string().trim().max(200),
    latitude: latitudeText,
    longitude: longitudeText,
    deviceType: looseDevice,
    deviceBrand: looseBrand,
    kind: z.enum(INSTALLATION_KINDS).default("INSTALLATION"),
    hasTempSensor: z.boolean(),
    checklist: z.array(z.enum(INSTALLATION_CHECKLIST)).max(INSTALLATION_CHECKLIST.length),
    notes: optionalText(2000),
    clientApprovedBy: optionalText(100).optional(),
    city: optionalText(60).optional(),
    /** Why the record is put on hold; required. */
    holdReason: z.string().trim().min(1, "Tell us why you are putting it on hold.").max(300),
    fill: fillLocationSchema.nullish(),
    base: installationBaseSchema.nullish(),
  })
  .refine((v) => (v.latitude === "") === (v.longitude === ""), {
    message: "Give both latitude and longitude, or neither.",
    path: ["latitude"],
  });
export type HoldInstallationInput = z.infer<typeof holdInstallationSchema>;

/** The office puts a completed installation back on hold, with the reason the technician sees. */
export const putOnHoldSchema = z.object({
  id: idParam,
  reason: z.string().trim().min(1, "Tell the technician what to fix.").max(300),
});
export type PutOnHoldInput = z.infer<typeof putOnHoldSchema>;

export const installationListQuerySchema = pagedQuerySchema.pick({ page: true, pageSize: true, search: true }).extend({
  customerId: idParam.optional(),
  status: z.enum(INSTALLATION_STATUSES).optional(),
  kind: z.enum(INSTALLATION_KINDS).optional(),
  /** Only records of this city (exact name, as on the City list). */
  city: optionalText(60).optional(),
  ...dateRangeFields,
});
export type InstallationListQuery = z.infer<typeof installationListQuerySchema>;

export type InstallationListItem = {
  id: string;
  vehicleNo: string;
  deviceId: string;
  customerName: string;
  /** The device model (shown as "Device model"). */
  deviceType: string;
  /** The device type: Core9, Others or any other the office added. */
  deviceBrand: string;
  kind: InstallationKind;
  location: string;
  city: string | null;
  installDate: string;
  createdBy: string | null;
  createdAt: string;
  status: InstallationStatus;
  /** Why it is on hold (empty when it is not). */
  holdReason: string;
  /** Name of the office user who put it on hold (empty when the technician held it, or it is not on hold). */
  holdBy: string;
  /** Photos and videos attached so far. */
  fileCount: number;
  /** Ids of the first few photos, shown as small previews in the list. */
  thumbs: string[];
};

export type InstallationDetail = Omit<InstallationListItem, "fileCount" | "thumbs"> & {
  /** The office hides the Connection photo of removals, so its box is left out too. */
  hideConnectionPhoto?: boolean;
  customerId: string | null;
  simNo: string | null;
  imei: string | null;
  /** Where the technician's phone was when the form was saved. */
  fill: { lat: number; lng: number; accuracy: number | null; at: string } | null;
  /** Earlier positions (oldest first), kept when the form was saved again after an office hold. */
  fillHistory: { lat: number; lng: number; accuracy: number | null; at: string }[];
  /** When the office put it on hold. */
  holdAt: string | null;
  latitude: number | null;
  longitude: number | null;
  hasTempSensor: boolean;
  checklist: string[];
  notes: string | null;
  /** Name of the client's person (POC) who approved the work on site. */
  clientApprovedBy: string | null;
  /** The city of the job. */
  city: string | null;
  /** Labeled photos and the video. */
  files: MediaDto[];
  /** Other photos (no label). */
  photos: MediaDto[];
};

/** GET .../installations/lookup?vehicleNo= — the vehicle number whose earlier record fills an uninstallation or tampering form. */
export const vehicleLookupQuerySchema = z.object({ vehicleNo: z.string().trim().min(1).max(30) });

/** What an earlier record of a vehicle gives to a new form. */
export type VehicleLookup = {
  vehicleNo: string;
  deviceId: string;
  customerId: string | null;
  customerName: string;
  deviceType: string;
  deviceBrand: string;
  simNo: string;
  imei: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  /** The record it came from. */
  kind: InstallationKind;
  installDate: string;
  /** The vehicle's state: its latest finished record, but an uninstallation only when no device is left on the vehicle. */
  latestKind: InstallationKind;
  latestDate: string;
};

/** "CHECKING was already uninstalled on 2026-12-08. …" — why an uninstallation or tampering is refused. */
export const alreadyUninstalledMessage = (vehicleNo: string, date: string, deviceId?: string) =>
  deviceId
    ? `Device ${deviceId} was already uninstalled from ${vehicleNo} on ${date}. Choose New installation if it is being fitted again.`
    : `${vehicleNo} was already uninstalled on ${date}. Choose New installation if it is being fitted again.`;

/** Device IDs are compared without caring about capital letters or spaces around them. */
export const deviceKey = (deviceId: string) => deviceId.trim().toLowerCase();

/**
 * The devices that are still on a vehicle, from its finished records (newest first): a device is gone when its latest
 * record is an uninstallation. A vehicle can carry several devices (for example a tracker and a dashcam).
 */
export function devicesOnVehicle<T extends { kind: unknown; deviceId: string }>(newestFirst: T[]): string[] {
  const seen = new Set<string>();
  const on: string[] = [];
  for (const r of newestFirst) {
    const key = deviceKey(r.deviceId);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!takesDeviceOff(r.kind)) on.push(r.deviceId.trim());
  }
  return on;
}

/**
 * The record that tells the state of a vehicle (finished records, newest first): the newest one, unless it is the
 * uninstallation of one device while another is still on the vehicle; then the newest record that is not an
 * uninstallation. So the vehicle counts as "uninstalled" only when every device has been removed.
 */
export function latestOfVehicle<T extends { kind: unknown; deviceId: string }>(newestFirst: T[]): T | undefined {
  if (newestFirst.length === 0) return undefined;
  if (devicesOnVehicle(newestFirst).length === 0) return newestFirst[0];
  return newestFirst.find((r) => !takesDeviceOff(r.kind));
}

/** "lex 12-34" and "LEX1234" are the same vehicle. */
export const compactVehicleNo = (v: string) => v.replace(/[^a-z0-9]/gi, "").toUpperCase();

/** A saved site (service address) of a company; the location of an installation can be picked from these. */
export type SiteChoice = { id: string; label: string; lat: number | null; lng: number | null };
export type CustomerChoice = { id: string; name: string; sites: SiteChoice[] };

/** The counter cards above the installations list. */
export type InstallationSummary = {
  total: number;
  kinds: Record<InstallationKind, number>;
  onHold: number;
  /** Put on hold by the office, completed again by the technician, not approved yet. */
  inApproval: number;
  thisMonth: number;
  /** First day of this month in the company's zone, for the "This month" card's date filter. */
  monthStart: string;
};
