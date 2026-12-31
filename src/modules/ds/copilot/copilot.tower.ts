import "server-only";
import { dbFor, requirePagePermission, requireRole } from "@/lib/auth";
import type { CurrentUser } from "@/lib/ds/auth";
import { formatIn } from "@/lib/tz";
import { HEALTH_TABS, inHealthTab, OFFLINE_AGES, offlineAge, SAFETY_TYPES, SCORE_DAYS, TOWER_HOURS, towerScope, towerService, type HealthTab, type TowerFilter } from "@/modules/tower";
import { addDaysTo } from "@/modules/reports/reports.schema";

/**
 * What the assistant knows of the Control tower: the same rows and the same counting as Home, Vehicle health and Safety
 * alerts, for the open client only. Someone who may not open the page gets nothing from it here either.
 */
export function maySeeTower(user: CurrentUser, page: "/tower/health" | "/tower/safety"): boolean {
  try {
    requireRole(user.fsm, ["ADMIN", "DISPATCHER"]);
    requirePagePermission(user.fsm, page);
    return true;
  } catch {
    return false;
  }
}

/** The open client and fleets, and for a person limited to some transporters only theirs. */
function viewOf(user: CurrentUser): TowerFilter {
  const scope = towerScope(user);
  if (!user.transporters.length) return scope;
  return { ...scope, keep: (v) => user.transporters.includes(v.transporter ?? "") && (!scope.keep || scope.keep(v)) };
}

const when = (d: Date | null | undefined, tz: string) => (d ? formatIn(d, tz, "d MMM yyyy, HH:mm") : null);
const TABS = HEALTH_TABS.map((t) => t.key);
export const HEALTH_LISTS: readonly string[] = TABS;

export async function vehicleHealth(user: CurrentUser, i: { list?: unknown; search?: unknown; limit?: unknown }) {
  const tz = user.client.timeZone;
  const search = String(i.search ?? "").trim();
  const rows = await towerService.health(dbFor(user.fsm), user.fsm, { ...viewOf(user), search });
  const newest = rows.reduce<Date | null>((a, r) => (r.tower?.checkedAt && (!a || r.tower.checkedAt > a) ? r.tower.checkedAt : a), null);
  const list = TABS.find((t) => t === i.list);
  const chosen = list ? rows.filter((r) => inHealthTab(r, list)) : search ? rows : [];
  const offline = rows.filter((r) => inHealthTab(r, "offline"));
  const seen = (r: (typeof rows)[number]) => r.tower?.lastSeenAt?.getTime() ?? 0;
  const count = (t: HealthTab) => rows.filter((r) => inHealthTab(r, t)).length;
  return {
    lastReading: when(newest, tz) ?? "nothing read yet",
    meaning: `Offline: no signal for more than ${TOWER_HOURS} hours. Not alerting: online, but no alerts for more than ${TOWER_HOURS} hours.`,
    ...(search && { onlyVehiclesMatching: search }),
    vehiclesFollowed: rows.length,
    online: count("online"),
    offline: offline.length,
    offlineByAge: Object.fromEntries(OFFLINE_AGES.map((a) => [a.label, offline.filter((r) => offlineAge(r.tower) === a.key).length])),
    notAlerting: count("silent"),
    cameraBlocked: count("camera"),
    cameraMisaligned: count("view"),
    deviceFault: count("fault"),
    notInDriveSense: count("missing"),
    notReadYet: count("waiting"),
    outOfUse: count("out"),
    page: `/tower/health${list ? `?tab=${list}` : ""}`,
    ...((list || search) && {
      listed: chosen.length,
      // The longest away first.
      vehicles: chosen
        .sort((a, b) => seen(a) - seen(b))
        .slice(0, Math.max(1, Math.min(80, Number(i.limit) || 30)))
        .map((r) => ({
          vehicle: r.plate,
          transporter: r.transporter || "not recorded",
          state: HEALTH_TABS.filter((t) => t.key !== "online" && inHealthTab(r, t.key)).map((t) => t.label).join(", "),
          lastOnline: when(r.tower?.lastSeenAt, tz) ?? "never",
          ...(r.faults.length && { faults: r.faults.map((f) => f.label).join(", ") }),
        })),
    }),
  };
}

const LAST_DAYS = 14;
export async function safetyAlerts(user: CurrentUser, today: string) {
  const db = dbFor(user.fsm);
  const view = viewOf(user);
  const days = Array.from({ length: LAST_DAYS }, (_, n) => addDaysTo(today, n - LAST_DAYS + 1));
  const [counts, cases, rows] = await Promise.all([
    towerService.alertCounts(db, user.fsm, days, view),
    towerService.cases(db, user.fsm, view),
    towerService.health(db, user.fsm, view),
  ]);
  return {
    [`alertsLast${SCORE_DAYS}Days`]: counts.total,
    [`highNotReviewedLast${SCORE_DAYS}Days`]: counts.highNew,
    [`byTypeLast${LAST_DAYS}Days`]: Object.fromEntries(counts.types.sort((a, b) => b.count - a.count).map((t) => [SAFETY_TYPES[t.type]?.label ?? t.type, t.count])),
    perDay: Object.fromEntries(days.map((d, n) => [d, counts.perDay[n]])),
    openFollowUps: cases.filter((c) => !c.closedAt).length,
    highestRiskPoints: rows
      .filter((r) => r.state !== "OUT" && (counts.points.get(r.id) ?? 0) > 0)
      .sort((a, b) => counts.points.get(b.id)! - counts.points.get(a.id)!)
      .slice(0, 10)
      .map((r) => ({ vehicle: r.plate, transporter: r.transporter || "not recorded", points: counts.points.get(r.id) })),
    page: "/tower/safety",
  };
}
