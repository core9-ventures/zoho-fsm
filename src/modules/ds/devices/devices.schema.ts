import { z } from "zod";
import { STAGES } from "@/modules/ds/fleet/derive";

export const DEVICE_TYPES = [
  "DriveSense Device",
  "Front Camera",
  "Cabin Camera",
  "Third Camera",
  "Fourth Camera",
] as const;

const opt = z.string().trim().max(200).optional().or(z.literal(""));
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date")
  .optional()
  .or(z.literal(""));

/** Register or edit a device (legacy forms.js:262-279 device form). */
export const deviceSchema = z.object({
  serial: z.string().trim().min(3, "Enter the serial number").max(60),
  type: z.enum(DEVICE_TYPES).default("DriveSense Device"),
  model: opt,
  ownership: opt,
  supplier: opt,
  stage: z.enum(STAGES as [string, ...string[]]).default("Available"),
  location: opt,
  store: opt,
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
  imei: opt,
  sim: opt,
  purchaseDate: day,
  warrantyUntil: day,
  reason: z.string().trim().max(500).optional().or(z.literal("")),
});
export type DeviceInput = z.infer<typeof deviceSchema>;

/** Move one or many devices to a stage (legacy forms.js:282-292 bulk move; "Installed" only through a record). */
export const moveSchema = z.object({
  serials: z.array(z.string().min(1)).min(1, "Select devices").max(500),
  to: z.enum(STAGES.filter((s) => s !== "Installed") as [string, ...string[]]),
  reason: z.string().trim().min(4, "Enter a reason").max(500),
  vendor: opt,
  location: opt,
  /** Sending one fitted device for repair: the Core9 device fitted on the vehicle in its place. */
  replacement: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{4,60}$/, "Enter the serial number")
    .optional()
    .or(z.literal("")),
});
export type MoveInput = z.infer<typeof moveSchema>;

export const archiveSchema = z.object({
  serial: z.string().min(1),
  reason: z.string().trim().min(4, "Enter a reason").max(500),
});
