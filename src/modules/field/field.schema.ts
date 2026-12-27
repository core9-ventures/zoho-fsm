import type { AppointmentStatus, AttachmentKind, Priority, WorkOrderStatus } from "@prisma/client";
import { z } from "zod";
import type { Place } from "@/lib/geo";
import { idParam, optionalText } from "@/lib/validation";
import type { EvidenceDto, IssueDto, ServiceFormContext, ServiceFormDto, VoiceNoteDto } from "@/modules/work-orders";

const num = (min: number, max: number) => z.number().finite().min(min).max(max);

/** A GPS reading from the technician's phone. */
export const locationSchema = z.object({
  latitude: num(-90, 90),
  longitude: num(-180, 180),
  accuracy: num(0, 1_000_000).nullish(),
  speed: num(0, 1_000).nullish(),
  heading: num(0, 360).nullish(),
});
export type LocationInput = z.infer<typeof locationSchema>;

/** Most readings one batch may hold (the phone sends what it collected without a signal, 100 at a time). */
export const MAX_LOCATION_BATCH = 200;

/** GPS readings collected on the phone while it had no signal, each with the time it was taken. */
export const locationBatchSchema = z.object({
  points: z
    .array(locationSchema.extend({ recordedAt: z.string().datetime({ offset: true }) }))
    .min(1)
    .max(MAX_LOCATION_BATCH),
});
export type LocationBatchInput = z.infer<typeof locationBatchSchema>;

export const FIELD_ACTIONS = ["on-my-way", "start", "hold", "resume", "complete"] as const;
export type FieldAction = (typeof FIELD_ACTIONS)[number];

export const transitionSchema = z.object({
  action: z.enum(FIELD_ACTIONS),
  reason: optionalText(1000).optional(),
  location: locationSchema.nullish(),
});
export type TransitionInput = z.infer<typeof transitionSchema>;

export const FIELD_ACTION_LABEL: Record<FieldAction, string> = {
  "on-my-way": "On my way",
  start: "Start work",
  hold: "Put on hold",
  resume: "Resume work",
  complete: "Complete job",
};

export const noteInputSchema = z.object({ text: z.string().trim().min(1, "Write a note.").max(4000) });

export const addPartSchema = z.object({
  serviceItemId: idParam,
  qty: z
    .number({ invalid_type_error: "Enter a quantity." })
    .gt(0, "Quantity must be more than 0.")
    .max(1000, "Too large.")
    .refine((n) => Number.isInteger(Number((n * 100).toFixed(6))), "Use at most 2 decimals."),
});
export type AddPartInput = z.infer<typeof addPartSchema>;

export type FieldJob = {
  workOrderId: string;
  number: string;
  title: string;
  status: WorkOrderStatus;
  visitStatus: AppointmentStatus;
  priority: Priority;
  customerName: string;
  customerPhone: string | null;
  siteLabel: string | null;
  assetName: string | null;
  /** "yyyy-MM-dd" in the company zone. */
  day: string;
  startTime: string;
  endTime: string;
};

export type FieldJobList = { today: string; timeZone: string; jobs: FieldJob[] };

export type FieldJobDetail = {
  id: string;
  number: string;
  title: string;
  description: string | null;
  status: WorkOrderStatus;
  priority: Priority;
  customer: { name: string; phone: string | null };
  address: { label: string | null; fullAddress: string; latitude: number | null; longitude: number | null } | null;
  assetName: string | null;
  visit: { day: string; startTime: string; endTime: string; status: AppointmentStatus };
  actions: FieldAction[];
  checkedInAt: string | null;
  checklist: { id: string; text: string; isDone: boolean }[];
  parts: { id: string; description: string; qty: number }[];
  notes: { id: string; text: string; author: string | null; createdAt: string; mine: boolean }[];
  /** Ordinary photos and the signature (not before/after proof). */
  photos: { id: string; fileName: string; kind: AttachmentKind; authorId: string | null }[];
  /** A temperature sensor is installed: two more labeled photos are expected. */
  hasTempSensor: boolean;
  /** Before/after proof of the reported problem. */
  evidence: EvidenceDto;
  /** Extra problems found on site, each with its own proof. */
  issues: IssueDto[];
  /** The DriveSense job form (optional for the technician). */
  serviceForm: ServiceFormDto | null;
  formContext: ServiceFormContext;
  /** Spoken notes on the job. */
  voiceNotes: VoiceNoteDto[];
  /** The signed-in technician (they may remove only their own files). */
  meId: string;
  requireSignature: boolean;
  hasSignature: boolean;
  closed: boolean;
};

export type PartOption = { id: string; name: string; sku: string | null };

/** Why a vehicle needs a visit: a repair (redo), the quarterly service, or a device to take out. */
export type NearbyKind = "REDO" | "SERVICE" | "REMOVAL";
export const NEARBY_LABEL: Record<NearbyKind, string> = { REDO: "Redo", SERVICE: "Service", REMOVAL: "Removal" };
/** How far around a technician vehicles are looked for (kilometres). */
export const NEARBY_KM = 50;

/** A vehicle near a technician that needs a visit. */
export type NearbyVehicle = {
  id: string;
  plate: string;
  customer: string;
  transporter: string | null;
  kind: NearbyKind;
  why: string[];
  lat: number;
  lng: number;
  /** When it was there: its newest alert with a position. */
  seenAt: string;
  km: number;
};

export const assignNearbySchema = z.object({
  technicianId: idParam,
  vehicleId: idParam,
  kind: z.enum(["REDO", "SERVICE", "REMOVAL"]),
});
export type AssignNearbyInput = z.infer<typeof assignNearbySchema>;

/** One piece of work and where the technician was when it started and ended. */
export type JobStop = {
  id: string;
  technician: string;
  what: string;
  customer: string;
  href: string;
  site: { lat: number; lng: number } | null;
  start: Place | null;
  end: Place | null;
};

export type LiveTechnician = {
  id: string;
  name: string;
  color: string;
  location: { latitude: number; longitude: number; recordedAt: string; accuracy: number | null } | null;
  job: { number: string; title: string; customerName: string; status: AppointmentStatus } | null;
};
