import { distanceKm } from "@/lib/geo";

/**
 * Who gets a job, and when. No database here, so it can be tested on its own. Times are the company's wall clock,
 * written as if it were UTC: that keeps working hours simple.
 */
export const VISIT_MIN = 60;
export const PLAN_DAYS = 14;
const MIN = 60_000;
const DAY = 86_400_000;
const STEP = 30 * MIN;
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
/** Road speed used to weigh distance against waiting. */
const KM_PER_HOUR = 40;
/** The distance assumed when nobody knows where the vehicle or the technician is. */
const UNKNOWN_KM = 40;

export type Point = { lat: number; lng: number };
export type Tech = {
  id: string;
  name: string;
  workStart: string;
  workEnd: string;
  workingDays: string[];
  /** Taken times, also those the bot has just suggested. */
  busy: { start: number; end: number }[];
  at: Point | null;
  /** Limited to these transporters (empty: all). */
  transporters: string[];
};
export type OpenJob = { id: string; at: Point | null; transporter: string | null };
export type Suggestion = { job: string; tech: string; name: string; start: number; km: number | null; booked: number };

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** The first free hour inside the working hours, from half an hour after `now`. null: nothing free in the next two weeks. */
export function nextSlot(t: Pick<Tech, "workStart" | "workEnd" | "workingDays" | "busy">, now: number, min = VISIT_MIN): number | null {
  const busy = [...t.busy].sort((a, b) => a.start - b.start);
  const earliest = Math.ceil((now + STEP) / STEP) * STEP;
  for (let day = Math.floor(now / DAY) * DAY, i = 0; i <= PLAN_DAYS; i++, day += DAY) {
    if (!t.workingDays.includes(DAYS[new Date(day).getUTCDay()])) continue;
    const close = day + minutes(t.workEnd) * MIN;
    let start = Math.max(earliest, day + minutes(t.workStart) * MIN);
    for (const b of busy) {
      if (b.end <= start) continue;
      if (b.start >= start + min * MIN) break;
      start = Math.ceil(b.end / STEP) * STEP;
    }
    if (start + min * MIN <= close) return start;
  }
  return null;
}

/**
 * One technician and hour per job, in the order given. The winner is there first: waiting time and driving time added up.
 * Each suggestion fills that technician's day, so ten jobs do not all go to the same person.
 */
export function suggest(jobs: OpenJob[], techs: Tech[], now: number, inScope: (transporter: string | null, scope: string[]) => boolean): Suggestion[] {
  const people = techs.map((t) => ({ ...t, busy: [...t.busy] }));
  const out: Suggestion[] = [];
  for (const job of jobs) {
    const best = people
      .filter((t) => !t.transporters.length || inScope(job.transporter, t.transporters))
      .flatMap((t) => {
        const start = nextSlot(t, now);
        if (start === null) return [];
        const km = t.at && job.at ? distanceKm(t.at.lat, t.at.lng, job.at.lat, job.at.lng) : null;
        return [{ t, start, km, cost: start + ((km ?? UNKNOWN_KM) / KM_PER_HOUR) * 60 * MIN }];
      })
      .sort((a, b) => a.cost - b.cost || a.t.busy.length - b.t.busy.length || a.t.name.localeCompare(b.t.name))[0];
    if (!best) continue;
    out.push({ job: job.id, tech: best.t.id, name: best.t.name, start: best.start, km: best.km, booked: best.t.busy.length });
    best.t.busy.push({ start: best.start, end: best.start + VISIT_MIN * MIN });
  }
  return out;
}
