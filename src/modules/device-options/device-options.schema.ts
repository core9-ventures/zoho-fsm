import { z } from "zod";
import { DEFAULT_DEVICE_BRAND, DEVICE_BRANDS, DEVICE_TYPES } from "@/modules/installations/installations.schema";
import { idParam } from "@/lib/validation";

/**
 * MODEL = "Device model" (GPS tracker, Dashcam, ...), TYPE = "Device type" (Core9, Others, ...), CITY = the city of the
 * job (Lahore, Karachi, ...). All three are lists the office edits.
 */
export const DEVICE_OPTION_GROUPS = ["MODEL", "TYPE", "CITY"] as const;
export type DeviceOptionGroup = (typeof DEVICE_OPTION_GROUPS)[number];
export const DEVICE_OPTION_GROUP_LABEL: Record<DeviceOptionGroup, string> = {
  MODEL: "Device model",
  TYPE: "Device type",
  CITY: "City",
};

/** The cities of Pakistan a company starts with, A to Z. The office can add, rename or turn off any of them. */
export const DEFAULT_CITIES = [
  "Abbottabad", "Attock", "Bahawalnagar", "Bahawalpur", "Burewala", "Chaman", "Chiniot", "Dera Ghazi Khan",
  "Dera Ismail Khan", "Faisalabad", "Gilgit", "Gujranwala", "Gujrat", "Gwadar", "Hafizabad", "Hub", "Hyderabad",
  "Islamabad", "Jacobabad", "Jhang", "Jhelum", "Kamoke", "Karachi", "Kasur", "Khanewal", "Khuzdar", "Kohat", "Kotri",
  "Lahore", "Larkana", "Mandi Bahauddin", "Mardan", "Mingora", "Mirpur", "Mirpur Khas", "Multan", "Muzaffarabad",
  "Muzaffargarh", "Nawabshah", "Okara", "Peshawar", "Quetta", "Rahim Yar Khan", "Rawalpindi", "Sadiqabad", "Sahiwal",
  "Sargodha", "Sheikhupura", "Sialkot", "Skardu", "Sukkur", "Swabi", "Turbat", "Vehari", "Wah Cantonment",
];

/** What a company starts with; also what an app shows before it has ever been online. */
export const DEFAULT_DEVICE_OPTIONS: { models: string[]; types: string[]; cities: string[]; defaultType: string } = {
  models: [...DEVICE_TYPES],
  types: [...DEVICE_BRANDS],
  cities: [...DEFAULT_CITIES],
  defaultType: DEFAULT_DEVICE_BRAND,
};

const optionName = z.string().trim().min(1, "Enter a name.").max(60, "Use at most 60 characters.");

export const createDeviceOptionSchema = z.object({ group: z.enum(DEVICE_OPTION_GROUPS), name: optionName });
export type CreateDeviceOptionInput = z.infer<typeof createDeviceOptionSchema>;

/** What can change on an entry: its name, whether it is offered (or both). */
export const deviceOptionPatchSchema = z
  .object({ name: optionName.optional(), isActive: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.isActive !== undefined, { message: "Nothing to change." });
export const updateDeviceOptionSchema = z
  .object({ id: idParam, name: optionName.optional(), isActive: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.isActive !== undefined, { message: "Nothing to change." });
export type UpdateDeviceOptionInput = z.infer<typeof updateDeviceOptionSchema>;

export type DeviceOptionItem = { id: string; group: DeviceOptionGroup; name: string; isActive: boolean; sortOrder: number };

/** Everything the office sees (turned-off entries included) and what the forms use (active names only). */
export type DeviceOptions = { models: DeviceOptionItem[]; types: DeviceOptionItem[]; cities: DeviceOptionItem[] };
/** `cities` is missing in what an older server sent (and a phone saved), so readers fall back to the defaults. */
export type DeviceOptionNames = { models: string[]; types: string[]; cities?: string[]; defaultType: string };
