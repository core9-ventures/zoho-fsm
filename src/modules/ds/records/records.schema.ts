import { z } from "zod";
import { ALL_TYPES, EV_CATS, INSTALL_TYPES, REGIONS, STAGES } from "@/modules/ds/fleet/derive";

const opt = z.string().trim().max(200).optional().or(z.literal(""));
/** Statuses a person can save a record with; "Submitted" only comes from submit(). */
export const OPEN_STATUS = ["Draft", "Scheduled", "In progress"] as const;
export const HW_STATES = ["OK", "Faulty", "Missing", "Replaced"] as const;
/** Who owns the device being fitted: the client's inventory or Core9's own stock. Stored on the device as its
 * ownership. The form offers only the client's own choices (lib/clients.ts). */
export const DEVICE_OWNERS = ["Unilever-owned", "Client-owned", "Core9-owned"] as const;

/** A plate that is not in the fleet yet, entered on an installation: it joins the fleet when the record is saved. */
export const newVehicleSchema = z.object({
  plate: z.string().trim().min(3, "Enter the plate number").max(20),
  transporter: z.string().trim().min(1, "Enter the transporter").max(100),
  region: z.enum(REGIONS as [string, ...string[]], { message: "Choose the region" }),
  fleet: z.enum(["Primary", "Secondary"]).optional(),
});

/** Where a technician's phone was, as on the installation form of the technician app. */
export const fixSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(1_000_000),
});

/** The record form (legacy forms.js:15-150 readForm). */
export const recordSchema = z.object({
  type: z.enum(ALL_TYPES as [string, ...string[]]),
  vid: z.string().trim().min(1, "Select a vehicle").max(40),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date"),
  time: opt,
  status: z.enum(OPEN_STATUS).default("Draft"),
  techName: opt,
  po: opt,
  device: opt,
  newDevice: opt,
  /** Required when a device is fitted (installation, reinstallation, replacement). */
  deviceOwner: z.enum(["", ...DEVICE_OWNERS] as [string, ...string[]]).optional(),
  newVehicle: newVehicleSchema.nullable().optional(),
  removeTo: z.enum(["", ...STAGES] as [string, ...string[]]).optional(),
  leaving: z.boolean().default(false),
  tampering: z.array(z.string().max(60)).max(20).default([]),
  checks: z.record(z.boolean()).default({}),
  hwCheck: z.record(z.enum(HW_STATES)).default({}),
  notes: z.string().trim().max(5000).optional().or(z.literal("")),
  location: opt,
  gps: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      src: z.string().max(100).optional(),
    })
    .nullable()
    .optional(),
  sig: z
    .object({
      // signature images as data URLs (PNG from the canvas); ~60 KB each is plenty
      tech: z
        .string()
        .max(200_000)
        .regex(/^data:image\/png;base64,/)
        .nullable()
        .optional(),
      customer: z
        .string()
        .max(200_000)
        .regex(/^data:image\/png;base64,/)
        .nullable()
        .optional(),
      customerName: z.string().max(120).optional(),
    })
    .nullable()
    .optional(),
});
export type RecordInput = z.infer<typeof recordSchema>;

/** An installation done before this app: what an old paper or list still says. */
export const oldInstallationSchema = z.object({
  type: z.enum(INSTALL_TYPES as [string, ...string[]]),
  vid: z.string().trim().min(1, "Choose a vehicle").max(40),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date"),
  device: z.string().trim().min(1, "Enter the device number").max(40),
  newDevice: opt,
  techName: opt,
  notes: z.string().trim().max(5000).optional().or(z.literal("")),
});
export type OldInstallationInput = z.input<typeof oldInstallationSchema>;

/** "Start work" on a visit: `fix` is null when the phone's location is off, `at` is the phone's time (it may be sent later). */
export const startSchema = z.object({ fix: fixSchema.nullable(), at: z.string().datetime().optional() });
export type StartInput = z.infer<typeof startSchema>;

export const reasonSchema = z.object({
  code: z.string().min(1),
  reason: z.string().trim().min(4, "Enter a reason").max(1000),
});

export const evidenceCategory = z.enum(EV_CATS as [string, ...string[]]);
