import { z } from "zod";
import { idParam } from "@/lib/validation";

/** What a planned visit can be for. `job`: the word before the plate in the technician's job. */
export const VISIT_KINDS = [
  { type: "Service", label: "Service", job: "Service" },
  { type: "Redo Service", label: "Redo", job: "Redo" },
  { type: "New Installation", label: "Installation", job: "Installation" },
  { type: "Reinstallation", label: "Reinstallation", job: "Reinstallation" },
  { type: "Device Replacement", label: "Replacement", job: "Replacement" },
  { type: "Device Removal", label: "Uninstallation", job: "Removal" },
] as const;
const TYPES = VISIT_KINDS.map((k) => k.type) as [string, ...string[]];
export const kindOfVisit = (type: string) => VISIT_KINDS.find((k) => k.type === type) ?? VISIT_KINDS[0];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day.");
const time = z.string().regex(/^\d{2}:\d{2}$/, "Choose the time.");

export const logVisitSchema = z.object({
  vehicle: z.string().trim().min(1, "Choose the vehicle.").max(40),
  type: z.enum(TYPES, { message: "Choose what is needed." }),
  date: day,
  note: z.string().trim().max(1000),
});
export type LogVisitInput = z.infer<typeof logVisitSchema>;

export const assignVisitSchema = z.object({ code: z.string().min(1).max(60), technicianId: idParam, date: day, time });
export type AssignVisitInput = z.infer<typeof assignVisitSchema>;

export const cancelVisitSchema = z.object({ code: z.string().min(1).max(60), reason: z.string().trim().min(4, "Write a short reason.").max(300) });
export type CancelVisitInput = z.infer<typeof cancelVisitSchema>;

/** WAITING: nobody has it. GIVEN: a technician has it. WORKING: started. DONE: the job is done, the visit record is not sent yet. */
export type VisitState = "WAITING" | "GIVEN" | "WORKING" | "DONE";

export type PlannedVisit = {
  code: string;
  vid: string;
  plate: string;
  transporter: string | null;
  type: string;
  date: string;
  time: string;
  note: string;
  loggedBy: string | null;
  technician: { id: string; name: string } | null;
  job: { id: string; number: string } | null;
  state: VisitState;
  /** The day has passed and nobody started. */
  late: boolean;
};

/** `app`: works with the technician app, so an assigned visit becomes a job at an hour. */
export type VisitTechnician = { id: string; name: string; app: boolean; transporters: string[] };
