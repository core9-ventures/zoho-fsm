import { z } from "zod";
import { pagedQuerySchema } from "@/lib/pagination";
import { requiredText } from "@/lib/validation";
import { simNumber } from "@/modules/installations/installations.schema";
import { dateRangeFields } from "@/lib/date-range";

/**
 * FREE (shown as "In stock") until a new installation uses the device (USED, "Installed"); straight back to FREE when
 * it is uninstalled. FAULTY is set by the office and keeps the device from being offered for installation.
 */
export const DEVICE_STATUSES = ["FREE", "USED", "FAULTY"] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];
export const DEVICE_STATUS_LABEL: Record<DeviceStatus, string> = { FREE: "In stock", USED: "Installed", FAULTY: "Faulty" };
/** What the office may set by hand: In stock or Faulty. Installed is set by an installation record. */
export const DEVICE_SETTABLE_STATUSES = ["FREE", "FAULTY"] as const;
export const setDeviceStatusSchema = z.object({ status: z.enum(DEVICE_SETTABLE_STATUSES) });

/** One file can add at most this many devices, and the file itself is limited in size. */
export const IMPORT_MAX_ROWS = 5000;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** A phone keeps this many free devices for offline work (the newest ones). */
export const PHONE_STOCK_MAX = 5000;

/** The columns of the Excel file, in order. */
export const IMPORT_HEADERS = ["Device ID", "SIM No", "Device Model", "IMEI"] as const;

/** One row of the file after reading it (the same rules as the installation form). */
export const deviceRowSchema = z.object({
  deviceId: requiredText(60, "Device ID"),
  simNo: simNumber.refine((s) => s !== "", "Enter the SIM number."),
  // Any model name is accepted (for example "9KGP"); the sample file only suggests the common ones.
  deviceType: requiredText(60, "Device model"),
  imei: z.string().trim().regex(/^\d{15}$/, "An IMEI has exactly 15 digits."),
});
export type DeviceRow = z.infer<typeof deviceRowSchema>;

export const deviceListQuerySchema = pagedQuerySchema
  .pick({ page: true, pageSize: true, search: true })
  .extend({ status: z.enum(DEVICE_STATUSES).optional(), ...dateRangeFields });
export type DeviceListQuery = z.infer<typeof deviceListQuerySchema>;

/** A device of the stock list (office). */
export type DeviceItem = {
  id: string;
  deviceId: string;
  simNo: string;
  deviceType: string;
  imei: string;
  status: DeviceStatus;
  /** Vehicle it is installed on (while USED, or FAULTY on a vehicle). */
  vehicleNo: string;
  /** The vehicle asset it is on (null while in stock). */
  assetId: string | null;
  /** The vehicle's customer (empty while the device is in stock). */
  customerName: string;
  createdAt: string;
};

/** What the new-installation form (and the phone's saved stock) needs of a device. */
export type DeviceChoice = {
  id: string;
  deviceId: string;
  simNo: string;
  deviceType: string;
  imei: string;
};

/** The answer to "is this Device ID in stock?" while a technician types it. */
export type DeviceLookup = DeviceChoice & {
  status: DeviceStatus;
  /** Vehicle it is installed on (while USED). */
  vehicleNo: string;
};

// ---- Upload report ----
export type ImportIssue = { row: number; deviceId: string; reason: string };
export type ImportValues = { simNo: string; deviceType: string; imei: string };
/** A Device ID that is already in stock with other values: the office decides which version stays. */
export type ImportConflict = {
  row: number;
  deviceId: string;
  existing: ImportValues & { status: DeviceStatus };
  incoming: ImportValues;
};
export type ImportPreview = {
  /** Rows read from the file. */
  total: number;
  /** Devices that would be added. */
  newCount: number;
  /** Devices already in stock with exactly these values (nothing to do). */
  unchangedCount: number;
  conflicts: ImportConflict[];
  invalid: ImportIssue[];
};
export type ImportResult = {
  added: number;
  updated: number;
  /** Conflicts where the old values stayed. */
  kept: number;
  unchanged: number;
  invalid: ImportIssue[];
};
