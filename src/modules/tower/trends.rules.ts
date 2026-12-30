/**
 * Trend analysis: the rules of the Nestlé Fleet Safety Dashboard, for every client. No database and no network here.
 * Everything is counted per vehicle in service, so a fleet that grows does not look worse than it is.
 * Days are whole numbers (days since 1970).
 */

export type Kind = "night" | "continuous" | "phone" | "belt" | "fatigue" | "speed" | "abnormal" | "distraction" | "smoking";
export type Signal = "tampered" | "absent" | "blocked";

/** The violations that make the score. The four golden rules weigh most. */
export const KINDS: Record<Kind, { label: string; points: number; golden?: boolean }> = {
  night: { label: "Night driving", points: 5, golden: true },
  continuous: { label: "Continuous driving", points: 5, golden: true },
  phone: { label: "Phone use", points: 5, golden: true },
  belt: { label: "No seat belt", points: 5, golden: true },
  fatigue: { label: "Fatigue", points: 3 },
  speed: { label: "Overspeeding", points: 3 },
  abnormal: { label: "Abnormal behaviour", points: 3 },
  distraction: { label: "Distraction", points: 1 },
  smoking: { label: "Smoking", points: 1 },
};
export const KIND_KEYS = Object.keys(KINDS) as Kind[];

/** Tampering has a score of its own and is no part of the violation score. */
export const SIGNALS: Record<Signal, { label: string; points: number }> = {
  tampered: { label: "Camera tampering", points: 5 },
  absent: { label: "Misaligned or driver absent", points: 2 },
  blocked: { label: "Camera blocked", points: 1 },
};
export const SIGNAL_KEYS = Object.keys(SIGNALS) as Signal[];

/** Stored instead of the alarm type when the DriveSense team marked a camera alert as tampered. */
export const TAMPERED = "tampered";
const TYPES: Record<string, Kind | Signal> = {
  makeCalls: "phone",
  notWearingSeatBeltAlarm: "belt",
  fatigueDriving: "fatigue",
  fatigueDrivingAlarm: "fatigue",
  speedingAlarm: "speed",
  abnormalDrivingBehavior: "abnormal",
  distractedDriving: "distraction",
  smoke: "smoking",
  driverAnomaly: "absent",
  probeOcclusionAlarm: "blocked",
  [TAMPERED]: "tampered",
};
/** The alarm types to ask DriveSense and Hetu for. */
export const TREND_TYPES = Object.keys(TYPES).filter((t) => t !== TAMPERED);
export const CAMERA_TYPES = ["probeOcclusionAlarm", "driverAnomaly"];
/** Night and continuous driving come from a rule of DriveSense, not from the device: known by their name. */
export const kindOf = (type: string): Kind | Signal | null =>
  Object.hasOwn(TYPES, type) ? TYPES[type] : /night/i.test(type) ? "night" : /continuous/i.test(type) ? "continuous" : null;
export const isSignal = (k: Kind | Signal): k is Signal => Object.hasOwn(SIGNALS, k);

export type Band = "Compliant" | "Moderate" | "Risky";
const HALF = 9;
const HALF_TAMPER = 30;
export const scoreOf = (points: number) => (points > 0 ? (100 * points) / (points + HALF) : 0);
export const bandOf = (score: number): Band => (score < 50 ? "Compliant" : score < 80 ? "Moderate" : "Risky");
export const tamperBand = (score: number) => (score < 50 ? "Low" : score < 80 ? "Watch" : "High");
/** A vehicle that is a few days in service is counted as two weeks: one alert must not look like a disaster. */
const MIN_DAYS = 14;
/** Fewer days than this in a month say nothing about that month. */
const HISTORY_DAYS = 7;

const DAY = 86_400_000;
export const toDay = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
export const dayText = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);
export const per30 = (n: number, days: number) => (days > 0 ? (n / days) * 30 : 0);

export type Month = { key: string; label: string; from: number; to: number; whole: boolean };
export function monthsOf(from: number, to: number): Month[] {
  const out: Month[] = [];
  let [y, m] = dayText(from).split("-").map(Number);
  for (;;) {
    const first = Math.round(Date.UTC(y, m - 1, 1) / DAY);
    const last = Math.round(Date.UTC(y, m, 1) / DAY) - 1;
    if (first > to) return out;
    out.push({
      key: dayText(first).slice(0, 7),
      label: new Date(first * DAY).toLocaleDateString("en-GB", { timeZone: "UTC", month: "short", year: "2-digit" }),
      from: Math.max(first, from),
      to: Math.min(last, to),
      whole: first >= from && last <= to,
    });
    if (++m > 12) [y, m] = [y + 1, 1];
  }
}
const overlap = (a: { from: number; to: number }, b: { from: number; to: number }) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from) + 1);

/** A vehicle and the days it was in service and read. */
export type TrendVehicle = { id: string; plate: string; group: string; from: number; to: number };
/** Alerts of one vehicle, kind and month. */
export type Cell = { id: string; month: string; kind: Kind | Signal; n: number };

export type Trend = "Improving" | "Stable" | "Worsening";
type Span = { from: number; to: number };
/** The share of months that were compliant, and the newest month against the ones before. */
function historyOf(months: Month[], points: Map<string, number>, spans: Span[]) {
  const scores: number[] = [];
  for (const m of months) {
    const days = spans.reduce((s, x) => s + overlap(m, x), 0);
    if (days >= HISTORY_DAYS) scores.push(scoreOf(per30(points.get(m.key) ?? 0, days)));
  }
  let trend: Trend | null = null;
  if (scores.length >= 3) {
    const before = scores.slice(0, -1);
    const change = scores[scores.length - 1] - before.reduce((a, b) => a + b, 0) / before.length;
    trend = change <= -5 ? "Improving" : change >= 5 ? "Worsening" : "Stable";
  }
  return { share: scores.length ? scores.filter((s) => s < 50).length / scores.length : null, trend };
}
/** Four fifths how it is now, one fifth how the months before were. */
const finalScore = (now: number, share: number | null) => (share === null ? now : 0.8 * now + 0.2 * 100 * (1 - share));

type Counts = Partial<Record<Kind | Signal, number>>;
const add = <K>(m: Map<K, number>, k: K, n: number) => m.set(k, (m.get(k) ?? 0) + n);
const topKind = (c: Counts) => KIND_KEYS.reduce<Kind | null>((a, k) => ((c[k] ?? 0) > (a ? c[a]! : 0) ? k : a), null);

export type VehicleTrend = TrendVehicle & {
  days: number;
  n: number;
  golden: number;
  /** Months with a violation. */
  months: number;
  rate: number;
  score: number;
  band: Band;
  trend: Trend | null;
  counts: Counts;
  top: Kind | null;
  tamperPoints: number;
  tamperScore: number;
};
export type GroupTrend = { name: string; vehicles: number; days: number; n: number; rate: number; score: number; band: Band; trend: Trend | null; compliant: number; signals: number; signalVehicles: number; top: Kind | null };
export type MonthTrend = Month & { days: number; n: number; rate: number; perKind: Counts; perKindRate: Counts };

export type Trends = ReturnType<typeof trendsOf>;
/** Everything on the page, from the vehicles, their alerts per month and the period. */
export function trendsOf(all: TrendVehicle[], cells: Cell[], from: number, to: number) {
  const months = monthsOf(from, to);
  const floor = Math.min(MIN_DAYS, to - from + 1);
  const own = new Map<string, Cell[]>();
  for (const c of cells) {
    const list = own.get(c.id);
    if (list) list.push(c);
    else own.set(c.id, [c]);
  }
  const monthly = new Map<string, MonthTrend>(months.map((m) => [m.key, { ...m, days: 0, n: 0, rate: 0, perKind: {}, perKindRate: {} }]));
  const groups = new Map<string, { list: VehicleTrend[]; points: Map<string, number> }>();
  const vehicles: VehicleTrend[] = [];
  for (const v of all) {
    const span = { from: Math.max(v.from, from), to: Math.min(v.to, to) };
    if (span.from > span.to) continue;
    const days = Math.max(span.to - span.from + 1, floor);
    const counts: Counts = {};
    const points = new Map<string, number>();
    const seen = new Set<string>();
    let n = 0;
    let golden = 0;
    let total = 0;
    let tamperPoints = 0;
    for (const m of monthly.values()) m.days += overlap(m, span);
    for (const c of own.get(v.id) ?? []) {
      const m = monthly.get(c.month);
      if (!m || c.n <= 0) continue;
      counts[c.kind] = (counts[c.kind] ?? 0) + c.n;
      m.perKind[c.kind] = (m.perKind[c.kind] ?? 0) + c.n;
      if (isSignal(c.kind)) {
        tamperPoints += SIGNALS[c.kind].points * c.n;
        continue;
      }
      const kind = KINDS[c.kind];
      n += c.n;
      m.n += c.n;
      total += kind.points * c.n;
      if (kind.golden) golden += c.n;
      add(points, c.month, kind.points * c.n);
      seen.add(c.month);
    }
    const history = historyOf(months, points, [span]);
    const score = finalScore(scoreOf(per30(total, days)), history.share);
    const tamperIndex = per30(tamperPoints, days);
    const row: VehicleTrend = {
      ...v, ...span, days, n, golden, months: seen.size, rate: per30(n, days), score, band: bandOf(score), trend: history.trend, counts, top: topKind(counts),
      tamperPoints, tamperScore: tamperIndex > 0 ? (100 * tamperIndex) / (tamperIndex + HALF_TAMPER) : 0,
    };
    vehicles.push(row);
    const g = groups.get(v.group) ?? { list: [], points: new Map<string, number>() };
    g.list.push(row);
    for (const [k, p] of points) add(g.points, k, p);
    groups.set(v.group, g);
  }
  for (const m of monthly.values()) {
    m.rate = per30(m.n, m.days);
    for (const k of Object.keys(m.perKind) as (Kind | Signal)[]) m.perKindRate[k] = per30(m.perKind[k]!, m.days);
  }
  const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + f(x), 0);
  const countsOf = (list: VehicleTrend[]) => {
    const c: Counts = {};
    for (const v of list) for (const k of Object.keys(v.counts) as (Kind | Signal)[]) c[k] = (c[k] ?? 0) + v.counts[k]!;
    return c;
  };
  const signalsOf = (c: Counts) => (c.tampered ?? 0) + (c.absent ?? 0);
  const groupRows: GroupTrend[] = [...groups].map(([name, { list, points }]) => {
    const days = sum(list, (v) => v.days);
    const n = sum(list, (v) => v.n);
    const counts = countsOf(list);
    const history = historyOf(months, points, list);
    const score = finalScore(scoreOf(per30(sum([...points.values()], (x) => x), days)), history.share);
    return {
      name, vehicles: list.length, days, n, rate: per30(n, days), score, band: bandOf(score), trend: history.trend,
      compliant: list.filter((v) => v.band === "Compliant").length, signals: signalsOf(counts), signalVehicles: list.filter((v) => signalsOf(v.counts) > 0).length, top: topKind(counts),
    };
  });
  const days = sum(vehicles, (v) => v.days);
  const n = sum(vehicles, (v) => v.n);
  const inBand = (b: Band) => vehicles.filter((v) => v.band === b).length;
  return {
    from, to, vehicles, groups: groupRows, months: [...monthly.values()], counts: countsOf(vehicles), days, n, rate: per30(n, days),
    bands: { Compliant: inBand("Compliant"), Moderate: inBand("Moderate"), Risky: inBand("Risky") } satisfies Record<Band, number>,
    clean: vehicles.filter((v) => v.n === 0).length,
  };
}

// The lists --------------------------------------------------------------------------------------------------------------

export const PRIORITIES = [
  { key: "Critical", todo: "Act today" },
  { key: "High risk", todo: "Act this week" },
  { key: "Moderate", todo: "Coach and monitor" },
] as const;
export type Priority = (typeof PRIORITIES)[number]["key"];

/** Who needs action first. `recent`: golden rule violations of the last 30 days of the period, per vehicle. */
export function priorityList(vehicles: VehicleTrend[], recent: Map<string, number>) {
  return vehicles
    .flatMap((v) => {
      const p: Priority | null =
        (v.band === "Risky" && (recent.get(v.id) ?? 0) > 0) || (v.counts.tampered ?? 0) > 0 ? "Critical" : v.band === "Risky" ? "High risk" : v.band === "Moderate" ? "Moderate" : null;
      return p ? [{ ...v, priority: p, recent: recent.get(v.id) ?? 0 }] : [];
    })
    .sort((a, b) => rank(a.priority) - rank(b.priority) || b.score - a.score || a.plate.localeCompare(b.plate));
}
const rank = (p: Priority) => PRIORITIES.findIndex((x) => x.key === p);

/** Golden rules broken twice a month or more, in three months or more. */
export function repeatList(vehicles: VehicleTrend[]) {
  return vehicles
    .map((v) => ({ ...v, goldenRate: per30(v.golden, v.days) }))
    .filter((v) => v.goldenRate >= 2 && v.months >= 3)
    .map((v) => ({ ...v, review: v.band === "Risky" || v.goldenRate >= 3 ? ("Blacklist review" as const) : ("Disciplinary review" as const) }))
    .sort((a, b) => a.review.localeCompare(b.review) || b.goldenRate - a.goldenRate);
}

/** Vehicles to thank: a month or more in service with no or almost no violations. */
export function rewardList(vehicles: VehicleTrend[], periodDays: number) {
  return vehicles
    .filter((v) => v.days >= Math.min(30, periodDays) && (v.n === 0 || (v.rate <= 0.5 && v.golden === 0 && v.band === "Compliant")))
    .sort((a, b) => a.n - b.n || b.days - a.days);
}

// Key findings -----------------------------------------------------------------------------------------------------------

export type Finding = { title: string; big: string; good: boolean | null; text: string; tab: string; kind?: Kind };
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(Math.round(x * 100))}%`;
const change = (a: number, b: number) => (a ? (b - a) / a : 0);
const f1 = (x: number) => x.toLocaleString("en", { maximumFractionDigits: 1 });

/** What stands out, in words. `hours`: violations by hour of the day. */
export function findingsOf(t: Trends, hours: Partial<Record<Kind, number[]>>): Finding[] {
  if (!t.n) return [];
  const out: Finding[] = [];
  // Months in which no vehicle was read are left out, they would look like a sudden improvement.
  const ms = t.months.filter((m) => m.days > 0);
  if (ms.length >= 4) {
    const size = Math.min(3, Math.floor(ms.length / 2));
    const part = (list: MonthTrend[]) => ({
      name: `${list[0].label}${list.length > 1 ? ` to ${list[list.length - 1].label}` : ""}`,
      rate: per30(list.reduce((s, m) => s + m.n, 0), list.reduce((s, m) => s + m.days, 0)),
      count: (k: Kind) => list.reduce((s, m) => s + (m.perKind[k] ?? 0), 0),
      kind: (k: Kind) => per30(list.reduce((s, m) => s + (m.perKind[k] ?? 0), 0), list.reduce((s, m) => s + m.days, 0)),
    });
    const [a, b] = [part(ms.slice(0, size)), part(ms.slice(-size))];
    const c = change(a.rate, b.rate);
    out.push({ title: "Overall trend", big: signed(c), good: c <= 0, text: `Violations per vehicle went from ${f1(a.rate)} to ${f1(b.rate)} a month, ${a.name} against ${b.name}.`, tab: "overview" });
    const kinds = KIND_KEYS.filter((k) => a.count(k) >= 15 && b.count(k) >= 15).map((k) => ({ k, c: change(a.kind(k), b.kind(k)) }));
    const best = kinds.filter((x) => x.c <= -0.05).sort((x, y) => x.c - y.c)[0];
    const worst = kinds.filter((x) => x.c >= 0.05).sort((x, y) => y.c - x.c)[0];
    if (best) out.push({ title: "Biggest improvement", big: signed(best.c), good: true, text: `${KINDS[best.k].label}, per vehicle.`, tab: "types", kind: best.k });
    if (worst) out.push({ title: "Rising fastest", big: signed(worst.c), good: false, text: `${KINDS[worst.k].label}, per vehicle.`, tab: "types", kind: worst.k });
  }
  if (ms.length >= 3) {
    const last = ms[ms.length - 1];
    const before = ms.slice(-3, -1);
    const old = per30(before.reduce((s, m) => s + m.n, 0), before.reduce((s, m) => s + m.days, 0));
    if (old) {
      const c = change(old, last.rate);
      out.push({ title: "Latest month", big: signed(c), good: c < 0.05, text: `${last.label}${last.whole ? "" : " so far"} against the two months before.`, tab: "overview" });
    }
  }
  const night = hours.fatigue;
  const sum = (h: number[] | undefined, lo: number, hi: number) => (h ?? []).slice(lo, hi).reduce((s, x) => s + x, 0);
  if (night && sum(night, 0, 24) >= 20) {
    const evening = KIND_KEYS.reduce((s, k) => s + sum(hours[k], 20, 24), 0);
    const peak = night.indexOf(Math.max(...night));
    if (evening) {
      const share = sum(night, 20, 24) / evening;
      out.push({ title: "Fatigue in the evening", big: `${Math.round(share * 100)}%`, good: null, text: `of violations after 20:00 are fatigue. It peaks at ${String(peak).padStart(2, "0")}:00.`, tab: "types", kind: "fatigue" });
    }
  }
  const fleets = t.groups.filter((g) => g.vehicles >= 3).sort((a, b) => b.rate - a.rate);
  if (fleets.length >= 2)
    out.push({ title: "Highest risk", big: fleets[0].name, good: false, text: `${f1(fleets[0].rate)} violations per vehicle a month. The average is ${f1(t.rate)}.`, tab: "groups" });
  if (t.vehicles.length)
    out.push({
      title: "Compliance", big: `${Math.floor((t.bands.Compliant / t.vehicles.length) * 100)}%`, good: null,
      text: `${t.bands.Compliant} compliant (${t.clean} with no violation), ${t.bands.Moderate} moderate, ${t.bands.Risky} risky.`, tab: "vehicles",
    });
  return out;
}
