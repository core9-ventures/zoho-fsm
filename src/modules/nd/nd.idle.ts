import { z } from "zod";

/**
 * Devices installed long ago on vehicles that make no trips. Plain rules with no database or network. "More than 10 days"
 * means day 11 and later, as for the permanent devices.
 */

export type NdIdleLimits = { installedDays: number; redoDays: number; removalDays: number };
export const ND_INSTALLED_DAYS = 30;
/** How far back trips are read the first time. */
export const ND_TRIP_HISTORY_DAYS = 90;
/** "Leave it" hides a vehicle for this long. */
export const ND_LEAVE_DAYS = 30;

/** UNKNOWN: its trips were not read yet, so nothing may be said about it. NEW: installed a short time ago. */
export type NdIdleState = "UNKNOWN" | "NEW" | "USED" | "CHECK" | "LONG";

export type NdIdleFacts = { installedOn: Date | null; lastTripAt: Date | null; tripsFrom: Date | null; tripsTo: Date | null };

const DAY = 86_400_000;
const days = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY));

/**
 * Days without a trip, counted up to the last time trips were read (not to today, so a stopped worker does not make
 * every vehicle look idle). `atLeast`: no trip in the whole period that was read, so it may be longer.
 */
export function idleOf(d: NdIdleFacts, limits: NdIdleLimits, now = new Date()) {
  const installed = d.installedOn ? days(d.installedOn, now) : null;
  if (!d.tripsFrom || !d.tripsTo) return { state: "UNKNOWN" as NdIdleState, installed, idle: null, atLeast: false };
  const end = d.tripsTo < now ? d.tripsTo : now;
  const late = d.installedOn && d.installedOn > d.tripsFrom;
  const idle = days(d.lastTripAt ?? (late ? d.installedOn! : d.tripsFrom), end);
  const state: NdIdleState =
    installed !== null && installed <= limits.installedDays ? "NEW" : idle > limits.removalDays ? "LONG" : idle > limits.redoDays ? "CHECK" : "USED";
  return { state, installed, idle, atLeast: !d.lastTripAt && !late };
}

/** Is this vehicle waiting for somebody to decide? */
export const needsDecision = (d: { decision: string | null; quietUntil: Date | null }, now = new Date()) =>
  !d.decision || (d.decision === "LEAVE" && !!d.quietUntil && d.quietUntil <= now);

export const ndIdleDecisionSchema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1, "Tick at least one vehicle.").max(300),
  decision: z.enum(["REMOVE", "PERMANENT", "LEAVE"]),
});
export type NdIdleDecision = z.infer<typeof ndIdleDecisionSchema>;