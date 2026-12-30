import { z } from "zod";
import { distanceKm, type Fix } from "@/lib/geo";
import { hhmm, idParam, optionalDate, requiredText } from "@/lib/validation";

/** The selfies are stored as attachments of this type, on their attendance entry. */
export const ATTENDANCE = "ATTENDANCE";
/** How far from a job's map pin still counts as being there (a work place has a radius of its own). */
export const JOB_RADIUS_M = 300;
export const DEFAULT_RADIUS_M = 200;
/** A phone is never exact: this much of its own error is allowed on top of the radius, never more. */
const MARGIN_M = 100;
/** With a worse position than this nobody can say where the phone is. */
const WORST_ACCURACY_M = 500;

/** INSIDE: checked. OFF: the office switched the check off. NO_PIN: the job has no map pin. OPEN: no place assigned. */
export type FenceState = "INSIDE" | "OFF" | "NO_PIN" | "OPEN";
export const FENCE_LABEL: Record<FenceState, string> = {
  INSIDE: "At the place",
  OFF: "Location check off",
  NO_PIN: "Job has no map pin",
  OPEN: "No place assigned",
};

export type Site = { lat: number; lng: number; radius: number };
export const metresFrom = (fix: Fix | null, site: Site | null) => (fix && site ? Math.round(distanceKm(fix.lat, fix.lng, site.lat, site.lng) * 1000) : null);
export const distanceText = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);

/** Whether attendance may start here: the state to store, or the reason why not. */
export function checkFence(o: { site: Site | null; fix: Fix | null; off: boolean; name: string; job: boolean }): { fence: FenceState } | { refuse: string } {
  if (o.off) return { fence: "OFF" };
  if (!o.site) return { fence: o.job ? "NO_PIN" : "OPEN" };
  if (!o.fix) return { refuse: "Turn on your location and allow it for this app, then try again." };
  if (o.fix.accuracy > WORST_ACCURACY_M)
    return { refuse: `Your phone is not sure where you are (within ${distanceText(Math.round(o.fix.accuracy))}). Go outside or turn on GPS, then try again.` };
  const away = metresFrom(o.fix, o.site)!;
  if (away > o.site.radius + Math.min(o.fix.accuracy, MARGIN_M))
    return { refuse: `You are ${distanceText(away)} from ${o.name}. Go there to start, or ask the office to switch your location check off.` };
  return { fence: "INSIDE" };
}

/** Is the switch off today? `until` is the last day it is off. */
export const isOff = (rule: { fenceOff: boolean; offUntil: Date | null } | null | undefined, today: string) =>
  !!rule?.fenceOff && (!rule.offUntil || rule.offUntil.toISOString().slice(0, 10) >= today);

/** Ended somewhere else than the place (never refused, so nobody is stuck on duty). */
export const endedAway = (e: { endDistanceM: number | null; radiusM: number | null; endAccuracy: number | null }) =>
  e.endDistanceM != null && e.radiusM != null && e.endDistanceM > e.radiusM + Math.min(e.endAccuracy ?? 0, MARGIN_M);

/** The position fields of a multipart form; all empty when the phone gave no position. */
export const fixSchema = z
  .object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    accuracy: z.coerce.number().min(0).max(1_000_000),
  })
  .nullable();
export const startSchema = z.object({ placeId: idParam.optional(), workOrderId: idParam.optional(), fix: fixSchema }).refine((v) => !(v.placeId && v.workOrderId), "Choose one place.");
export const endSchema = z.object({ fix: fixSchema, /** Only for a job: finished, or to be continued later. */ job: z.enum(["done", "later"]).optional() });

export const placeSchema = z.object({
  id: idParam.optional(),
  name: requiredText(80, "Name"),
  lat: z.number({ required_error: "Put a pin on the map.", invalid_type_error: "Put a pin on the map." }).min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusM: z.number({ invalid_type_error: "Enter a number." }).int("Enter a whole number.").min(50, "At least 50 metres.").max(20_000, "At most 20,000 metres."),
  technicianIds: z.array(idParam).max(500),
});
export type PlaceInput = z.infer<typeof placeSchema>;

const day = /^\d{4}-\d{2}-\d{2}$/;
export const daySchema = z.string().regex(day).refine((s) => !Number.isNaN(Date.parse(s)));
export const ruleSchema = z
  .object({ technicianId: idParam, off: z.boolean(), until: optionalDate, reason: z.string().trim().max(200, "Use at most 200 characters.") })
  .refine((v) => !v.off || v.reason.length >= 3, { path: ["reason"], message: "Say why, for example: works at another place this week." });
export const officeEndSchema = z.object({ id: idParam, time: hhmm });
export const exportSchema = z.object({ from: daySchema, to: daySchema });

export type WorkOption = { placeId?: string; workOrderId?: string; name: string; note: string; site: Site | null };
export type AttendanceEntry = {
  id: string;
  technicianId: string;
  technician: string;
  day: string;
  place: string;
  workOrderId: string | null;
  site: Site | null;
  fence: FenceState;
  startAt: string;
  start: string;
  startFix: Fix | null;
  startDistanceM: number | null;
  startPhotoId: string | null;
  endAt: string | null;
  end: string;
  endFix: Fix | null;
  endDistanceM: number | null;
  endPhotoId: string | null;
  /** Ended outside the radius. */
  away: boolean;
  endedBy: string;
  minutes: number | null;
};
export type MyAttendance = { today: string; open: AttendanceEntry | null; entries: AttendanceEntry[]; options: WorkOption[]; checkOff: boolean; offReason: string; /** Nothing is assigned: any place is fine. */ anywhere: boolean };
export type PlaceRow = { id: string; name: string; lat: number; lng: number; radiusM: number; technicianIds: string[] };
export type TeamRow = { id: string; name: string; places: string[]; off: boolean; until: string; reason: string; setBy: string };

export const hoursText = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
