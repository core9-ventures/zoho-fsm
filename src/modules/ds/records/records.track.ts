import type { CurrentUser } from "@/lib/ds/auth";
import { canWriteRecords } from "@/lib/ds/permissions";
import type { Fix, Place } from "@/lib/geo";

/** Where and when a technician started and finished a visit, kept in the record's `extra.track`. */
export type TrackPoint = Place & { by: string; byId: string };
export type Track = { start?: TrackPoint; end?: TrackPoint };

export const trackOf = (extra: unknown): Track => ((extra ?? {}) as { track?: Track }).track ?? {};

const WEEK = 7 * 86_400_000;

/** The phone's time of a moment that was sent later. A clock that is ahead, or more than a week behind, is not believed. */
export function momentOf(at: string | undefined, now = new Date()) {
  const t = at ? Date.parse(at) : NaN;
  return t <= now.getTime() && t >= now.getTime() - WEEK ? new Date(t) : now;
}

export const pointOf = (user: { id: string; fullName: string }, fix: Fix | null | undefined, at = new Date()): TrackPoint => ({
  at: at.toISOString(),
  lat: fix ? +fix.lat.toFixed(6) : null,
  lng: fix ? +fix.lng.toFixed(6) : null,
  accuracy: fix ? Math.round(fix.accuracy) : null,
  by: user.fullName,
  byId: user.id,
});

/** The record's `extra` with this moment added. The first start and the first end stay: a correction later changes neither. */
export function withTrack(extra: unknown, part: Track) {
  const old = trackOf(extra);
  return { ...((extra ?? {}) as object), track: { ...old, ...part, ...(old.start && { start: old.start }), ...(old.end && { end: old.end }) } };
}

/** A technician of the DriveSense service: they start a visit and must be on site to finish it, as in the technician app. */
export const isFieldTech = (user: { fsm: { role: string } }) => user.fsm.role === "STANDARD_USER";
/** Old installations are typed in by Core9's office. */
export const canAddOldInstallations = (u: CurrentUser) => u.core9 && canWriteRecords(u) && !isFieldTech(u);
