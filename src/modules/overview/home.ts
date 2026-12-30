import "server-only";
import { dashOf, fleetOf, type OverviewContext } from "./overview.service";
import { dayLabel, lastDays } from "./overview.time";
import type { Chart, Counter, Dash, Who } from "./overview.types";
import { workPages } from "./todo";
import { dbFor } from "@/lib/auth";
import { logger } from "@/lib/logger";
import type { MenuModule, MenuPage } from "@/lib/modules";
import { todayIn } from "@/lib/tz";
import { ndSourceIsLive } from "@/modules/nd";
import { DRIVER_DAY, inHealthTab, NOISY_DAY, OFFLINE_AGES, offlineAge, SCORE_DAYS, towerScope, towerService, type OfflineAge, type TowerVehicleRow } from "@/modules/tower";

/** One job on Home: how many, what to do, and why or on which vehicles. */
export type Job = { value: number | string; action: string; why: string; vehicles?: string[]; href: string; urgent: boolean };
/** How the client is doing, in one figure. `share`: 0 to 100, drawn as a bar. */
export type Fact = { label: string; value: string; note: string; share?: number; href?: string };
/** One page of the Control tower on Home: two numbers and its chart, or why there are none. */
export type TowerCard = { title: string; href: string; numbers: Counter[]; chart?: Chart; note?: string };
export type HomeView = { facts: Fact[]; tower?: TowerCard[]; jobs: Record<Who, Job[]>; shared: Job[]; failed: string[]; /** Why part of it is unknown. */ missing?: string };

const TZ = "Asia/Karachi";
/** Read here in their own words, so the counters of these screens are not repeated. */
const OWN = new Set(["tower/health", "tower/safety", "tower/trends"]);

const AGE_JOB: Record<OfflineAge, { who: Who; action: string; urgent: boolean }> = {
  redo: { who: "visit", action: "Plan a redo", urgent: true },
  long: { who: "visit", action: "Repair it or take the device out", urgent: true },
  never: { who: "visit", action: "Check the installation", urgent: false },
  short: { who: "call", action: "Ask why the vehicle is offline", urgent: false },
};

const settled = async <T>(name: string, failed: string[], read: Promise<T>): Promise<T | null> =>
  read.catch((err) => {
    logger.error({ err, part: name }, "home.read_failed");
    failed.push(name);
    return null;
  });

/** The change against the week before, in words. */
export function weekNote(now: number, before: number) {
  if (!before) return "Nothing to compare with yet";
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? "Same as the week before" : `${Math.abs(pct)}% ${pct > 0 ? "more" : "fewer"} than the week before`;
}

/** Urgent work first, then the most of it. */
const byNeed = (a: Job, b: Job) => Number(b.urgent) - Number(a.urgent) || Number(b.value) - Number(a.value) || 0;

/** A client on the Clients page. `online` and `jobs` are the ones of its own Home. */
export type ClientCardView = { client: { id: string; key: string; name: string }; online: Fact | null; jobs: Pick<Job, "value" | "action" | "urgent">[] };
/** Jobs named on a card. */
const ON_CARD = 3;

/** Every client of this person on its own, from one read of the vehicles. */
export async function clientCards(c: OverviewContext): Promise<{ clients: ClientCardView[]; failed: boolean }> {
  const failed: string[] = [];
  const rows = c.open("/tower/health") ? await settled("Vehicle health", failed, towerService.health(dbFor(c.user), c.user)) : null;
  const clients = (c.ds?.clients ?? []).map((client): ClientCardView => {
    const card = { id: client.id, key: client.key, name: client.name };
    if (!rows) return { client: card, online: null, jobs: [] };
    const { keep } = towerScope({ client, viewFleets: [] });
    const own: HomeView = { facts: [], jobs: { visit: [], call: [], office: [] }, shared: [], failed: [] };
    health(own, rows.filter((r) => r.customerId === client.id && (!keep || keep(r))));
    const jobs = Object.values(own.jobs).flat().sort(byNeed).slice(0, ON_CARD);
    return { client: card, online: own.facts[0], jobs: jobs.map(({ value, action, urgent }) => ({ value, action, urgent })) };
  });
  return { clients, failed: failed.length > 0 };
}

/** The work the counters of these screens ask for, sorted by who does it. */
function addJobs(out: HomeView, pages: MenuPage[], dashes: (Dash | null)[]) {
  dashes.forEach((dash, i) => {
    if (!dash) return;
    if (dash.note?.includes("could not be read")) out.failed.push(pages[i].label);
    for (const k of dash.counters) {
      if (!k.todo || !k.href || k.value === 0) continue;
      const job = { value: k.value, action: k.todo, why: `${k.label}. ${k.hint}`, href: k.href, urgent: k.tone === "r" };
      if (dash.whole === true || k.shared) out.shared.push(job);
      else out.jobs[k.who ?? "office"].push(job);
    }
  });
  for (const list of [...Object.values(out.jobs), out.shared]) list.sort(byNeed);
}

/** The home of ND: the first figure of each of its screens, and what waits there. */
export async function ndHomeOf(menu: MenuModule[], c: OverviewContext): Promise<HomeView> {
  const out: HomeView = { facts: [], jobs: { visit: [], call: [], office: [] }, shared: [], failed: [] };
  const pages = menu.filter((m) => m.key.startsWith("nd-")).flatMap((m) => m.pages).filter((p) => p.key && p.key !== "nd/sites");
  const dashes = await Promise.all(pages.map((p) => settled<Dash>(p.label, out.failed, dashOf(p.key!, c))));
  for (const k of dashes.flatMap((d) => d?.counters.slice(0, 1) ?? [])) out.facts.push({ label: k.label, value: k.value.toLocaleString(), note: k.hint, href: k.href });
  addJobs(out, pages, dashes);
  if (!ndSourceIsLive() && pages.some((p) => p.key === "nd/trips")) out.missing = "DriveSense is not connected, so trips and warnings are not known.";
  return out;
}

/** Home for the office: one client, what waits for whom, and apart from that what all clients share. */
export async function homeOf(modules: MenuModule[], c: OverviewContext): Promise<HomeView> {
  const out: HomeView = { facts: [], jobs: { visit: [], call: [], office: [] }, shared: [], failed: [] };
  const { ds } = c;
  // ND has a home of its own.
  const pages = modules.flatMap(workPages).filter((p) => !OWN.has(p.key!) && (!p.key!.startsWith("nd/") || !ds));
  const db = dbFor(c.user);
  const view = ds ? towerScope(ds) : {};
  // Whole days only, so a morning is not compared with a full day.
  const days = lastDays(todayIn(TZ), 15).slice(0, 14);
  const [vehicles, alerts, cases, fleet, trends, ...dashes] = await Promise.all([
    c.open("/tower/health") ? settled("Vehicle health", out.failed, towerService.health(db, c.user, view)) : null,
    c.open("/tower/safety") ? settled("Safety alerts", out.failed, towerService.alertCounts(db, c.user, days, view)) : null,
    c.open("/tower/safety") ? settled("Follow-ups", out.failed, towerService.cases(db, c.user, view)) : null,
    ds && c.open("/ds/fleet") ? settled("Vehicles", out.failed, fleetOf(c)) : null,
    ds && c.open("/tower/trends") ? settled("Trend analysis", out.failed, dashOf("tower/trends", c)) : null,
    ...pages.map((p) => settled<Dash>(p.label, out.failed, dashOf(p.key!, c))),
  ]);

  if (vehicles) health(out, vehicles);
  if (fleet) {
    const { n } = fleet;
    out.facts.push({ label: "Device installed", value: `${n.active.toLocaleString()} of ${n.totalFleet.toLocaleString()}`, note: n.pending ? `${n.pending} wait for a device` : "Every vehicle has one", share: n.totalFleet ? (n.active / n.totalFleet) * 100 : 0, href: "/ds/fleet" });
    const tracked = fleet.fleet.records.some((r) => r.module === "Service");
    out.facts.push(
      tracked
        ? { label: "Serviced this quarter", value: `${n.completionPct}%`, note: `${n.servicedQ.toLocaleString()} of ${n.requiringService.toLocaleString()} due`, share: n.completionPct, href: c.open("/ds/service") ? "/ds/service" : undefined }
        : { label: "Serviced this quarter", value: "Not known", note: "No service visits recorded yet" },
    );
  }
  if (alerts) safety(out, alerts, vehicles);
  const open = cases?.filter((x) => !x.closedAt) ?? [];
  if (open.length)
    out.jobs.call.push({ value: open.length, action: "Close the follow-ups", why: "Safety cases still open", vehicles: open.map((x) => x.vehicle.plate), href: "/tower/safety?tab=cases", urgent: false });

  // Always one client: without a picked client there is nothing to show here.
  if (ds) out.tower = towerCards(vehicles, alerts && { days, ...alerts }, open.length, trends);
  addJobs(out, pages, dashes);
  return out;
}

function towerCards(
  vehicles: TowerVehicleRow[] | null,
  alerts: { days: string[]; perDay: number[]; highNew: number } | null,
  followUps: number,
  trends: Dash | null,
): TowerCard[] {
  const cards: TowerCard[] = [];
  if (vehicles) {
    const page = "/tower/health";
    const state = (s: TowerVehicleRow["state"]) => vehicles.filter((r) => r.state === s).length;
    const [working, silent, offline] = [state("WORKING"), state("SILENT"), state("OFFLINE")];
    cards.push({
      title: "Vehicle health",
      href: page,
      numbers: [
        { label: "Offline", value: offline, hint: "No signal", tone: "r", href: `${page}?tab=offline` },
        { label: "Camera blocked", value: vehicles.filter((r) => inHealthTab(r, "camera")).length, hint: "Last 48 hours", tone: "a", href: `${page}?tab=camera` },
      ],
      chart: {
        kind: "share",
        title: "Vehicles now",
        parts: [
          { label: "Working", value: working, tone: "g" },
          { label: "Not alerting", value: silent, tone: "a", href: `${page}?tab=silent` },
          { label: "Offline", value: offline, tone: "r", href: `${page}?tab=offline` },
        ],
      },
    });
  }
  if (alerts) {
    const page = "/tower/safety";
    cards.push({
      title: "Safety alerts",
      href: page,
      numbers: [
        { label: "High, not reviewed", value: alerts.highNew, hint: `Last ${SCORE_DAYS} days`, tone: "r", href: `${page}?tab=alerts&severity=HIGH&status=NEW` },
        { label: "Open follow-ups", value: followUps, hint: "Not closed yet", tone: "a", href: `${page}?tab=cases` },
      ],
      chart: { kind: "columns", title: "Driving alerts per day", rows: alerts.days.map((d, i) => ({ label: dayLabel(d), value: alerts.perDay[i] })) },
    });
  }
  if (trends) cards.push({ title: "Trend analysis", href: "/tower/trends", numbers: trends.counters.slice(0, 2), chart: trends.charts[0], note: trends.note });
  return cards;
}

function health(out: HomeView, rows: TowerVehicleRow[]) {
  const page = "/tower/health";
  const offline = rows.filter((r) => r.state === "OFFLINE");
  const silent = rows.filter((r) => r.state === "SILENT");
  const online = rows.filter((r) => r.state === "WORKING").length + silent.length;
  const known = online + offline.length;
  out.facts.push(
    known
      ? { label: "Vehicles online", value: `${Math.floor((online / known) * 100)}%`, note: `${online.toLocaleString()} of ${known.toLocaleString()} vehicles`, share: (online / known) * 100, href: page }
      : { label: "Vehicles online", value: "Not known", note: "Nothing has been read yet", href: page },
  );
  const add = (who: Who, list: TowerVehicleRow[], query: string, job: Pick<Job, "action" | "why" | "urgent">) => {
    if (list.length) out.jobs[who].push({ ...job, value: list.length, vehicles: list.map((v) => v.plate), href: `${page}?${query}` });
  };
  for (const a of OFFLINE_AGES) {
    const { who, ...job } = AGE_JOB[a.key];
    add(who, offline.filter((r) => offlineAge(r.tower) === a.key), `tab=offline&age=${a.key}`, { ...job, why: a.key === "never" ? a.label : `Offline ${a.label.toLowerCase()}` });
  }
  add("call", rows.filter((r) => r.blocked > 0).sort((a, b) => b.blocked - a.blocked), "tab=camera", { action: "Ask them to clear the camera", why: "Camera blocked in the last 48 hours", urgent: true });
  add("office", silent, "tab=silent", { action: "Test the device", why: "Online, but sends no alerts", urgent: false });
}

function safety(out: HomeView, a: Awaited<ReturnType<typeof towerService.alertCounts>>, rows: TowerVehicleRow[] | null) {
  const page = "/tower/safety";
  const sum = (list: number[]) => list.reduce((s, n) => s + n, 0);
  const week = sum(a.perDay.slice(7));
  out.facts.push({ label: "Driving alerts, last 7 days", value: week.toLocaleString(), note: weekNote(week, sum(a.perDay.slice(0, 7))), href: page });
  const plate = new Map(rows?.map((r) => [r.id, r.plate]));
  const over = (of: "high" | "driver", perDay: number) =>
    [...a.serious]
      .filter(([, n]) => n[of] > perDay * SCORE_DAYS)
      .sort(([, x], [, y]) => y[of] - x[of])
      .map(([id]) => plate.get(id) ?? "");
  const add = (who: Who, list: string[], show: string, job: Pick<Job, "action" | "why" | "urgent">) => {
    if (list.length) out.jobs[who].push({ ...job, value: list.length, vehicles: list.filter(Boolean), href: `${page}?tab=risk&show=${show}` });
  };
  add("call", over("driver", DRIVER_DAY), "driver", { action: "Talk about the driver", why: `Over ${DRIVER_DAY} drowsy or phone alerts a day`, urgent: true });
  add("office", over("high", NOISY_DAY), "noisy", { action: "Check the camera setting", why: `Over ${NOISY_DAY} serious alerts a day, more than driving explains`, urgent: true });
}
