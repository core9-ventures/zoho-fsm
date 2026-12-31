import type { Metadata } from "next";
import Link from "next/link";
import { More, one, PausedNote, Pills, Tabs, time, TONE, type SP } from "../tower-bits";
import { Groups, Overview, Priority, Tampering, Types, Vehicles, type Section } from "./sections";
import { UrlSelect } from "@/components/data-table/url-select";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { dayText, KIND_KEYS, PERIODS, periodOf, towerIsLive, towerView, trendsService, type Band, type GroupBy, type Kind, type PeriodKey } from "@/modules/tower";

export const metadata: Metadata = { title: "Trend analysis" };
export const dynamic = "force-dynamic";

const TABS = ["overview", "priority", "vehicles", "groups", "types", "tampering"] as const;
const BANDS: Band[] = ["Risky", "Moderate", "Compliant"];
const PATH = "/tower/trends";

export default async function TowerTrendsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, PATH);
  const db = dbFor(user);
  const { filter, client, clients } = await towerView(db, user, one(sp.customer));
  const tab = TABS.find((x) => x === sp.tab) ?? "overview";
  const asked: GroupBy | undefined = sp.by === "fleet" || sp.by === "transporter" ? sp.by : undefined;
  const period = periodOf(one(sp.p), one(sp.from), one(sp.to));
  const group = one(sp.group);
  const search = one(sp.search).trim();
  const band = BANDS.find((b) => b === sp.band);
  const kind: Kind | undefined = KIND_KEYS.find((k) => k === sp.kind);
  const v = await trendsService.view(db, user, filter, { from: period.from, to: period.to, by: asked, group: group || undefined });
  const by = v.by;

  const params: Record<string, string> = {
    tab,
    customer: clients.length ? (client?.id ?? "") : "",
    p: period.key ?? "",
    from: period.key ? "" : dayText(period.from),
    to: period.key ? "" : dayText(period.to),
    by: asked ?? "",
    group,
    search,
    band: band ?? "",
    kind: kind ?? "",
  };
  const link = (over: Record<string, string>) => `${PATH}?${new URLSearchParams(Object.entries({ ...params, ...over }).filter(([, x]) => x))}`;
  const go = (t: string, over: Record<string, string> = {}) => link({ tab: t, band: "", kind: "", ...over });
  const words = search.toLowerCase();
  const s: Section = {
    v,
    by,
    band,
    kind,
    link,
    go,
    edit: !user.customRoleId || hasPermission(user.permissions, "tower:edit"),
    found: (x) => !words || x.plate.toLowerCase().includes(words) || [v.about.get(x.id)?.transporter, v.about.get(x.id)?.fleet].some((g) => g?.toLowerCase().includes(words)),
  };
  const groupWord = by === "fleet" ? "Fleets" : "Transporters";
  const { unread, noStart, growing } = v.missing;
  const notes = [
    growing > 0 && `Older days of ${growing.toLocaleString()} vehicles are still being read, so early months can be missing.`,
    unread > 0 && `${unread.toLocaleString()} vehicles are not counted: never online, or not read yet.`,
    noStart > 0 && `${noStart.toLocaleString()} vehicles are not counted: no installation date and no alert.`,
  ].filter((x) => typeof x === "string");
  const listed = {
    overview: 0,
    priority: v.priority.filter(s.found).length,
    vehicles: v.t.vehicles.filter((x) => s.found(x) && (!band || x.band === band)).length,
    groups: v.t.groups.length,
    types: 0,
    tampering: v.t.vehicles.filter((x) => s.found(x) && x.tamperPoints > 0).length,
  }[tab];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Trend analysis</h1>
        <p className="text-muted-foreground text-sm">
          Is driving getting safer{client ? ` at ${client.name}` : ""}? Counted per vehicle in service. No driver names are shown or stored.
        </p>
      </div>
      <PausedNote fn="trends-read" />
      {!towerIsLive() && (
        <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${TONE.amber}`}>
          DriveSense is not connected here, so no alert history is read.
        </p>
      )}
      <Pills label="Client" items={clients.map((c) => ({ label: c.shortName ?? c.name, href: link({ customer: c.id, group: "" }), on: client?.id === c.id }))} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Pills
          label="Period"
          items={(Object.keys(PERIODS) as PeriodKey[]).map((p) => ({ label: PERIODS[p].label, href: link({ p, from: "", to: "" }), on: period.key === p }))}
        />
        <form action={PATH} className="flex items-center gap-1 text-sm">
          {Object.entries(params).map(([k, x]) => (x && !["p", "from", "to"].includes(k) ? <input key={k} type="hidden" name={k} value={x} /> : null))}
          <input type="date" name="from" aria-label="From" defaultValue={dayText(period.from)} className="bg-background h-9 rounded-md border px-2" />
          <input type="date" name="to" aria-label="To" defaultValue={dayText(period.to)} className="bg-background h-9 rounded-md border px-2" />
          <button className="h-9 rounded-md border px-3">Apply</button>
        </form>
        <UrlSelect param="group" label={groupWord} allLabel={`All ${groupWord.toLowerCase()}`} options={v.groupNames.map((g) => ({ value: g, label: g }))} />
        <Link href={link({ by: by === "fleet" ? "transporter" : "fleet", group: "" })} className="text-primary text-sm hover:underline">
          Compare {by === "fleet" ? "transporters" : "fleets"} instead
        </Link>
      </div>
      {(v.readAt || notes.length > 0) && (
        <p className="text-muted-foreground text-xs">
          {v.readAt && `Last reading ${time(v.readAt)}, every hour. `}
          {notes.join(" ")}
        </p>
      )}
      <Tabs
        label="Trend lists"
        current={tab}
        tabs={[
          { key: "overview", label: "Overview", href: go("overview") },
          { key: "priority", label: "Priority", count: v.priority.filter((x) => x.priority !== "Moderate").length, href: go("priority") },
          { key: "vehicles", label: "Vehicles", count: v.t.vehicles.length, href: go("vehicles") },
          { key: "groups", label: groupWord, count: v.t.groups.length, href: go("groups") },
          { key: "types", label: "Alert types", href: go("types") },
          { key: "tampering", label: "Tampering", href: go("tampering") },
        ]}
      />
      {tab === "overview" && <Overview {...s} />}
      {tab === "priority" && <Priority {...s} />}
      {tab === "vehicles" && <Vehicles {...s} />}
      {tab === "groups" && <Groups {...s} />}
      {tab === "types" && <Types {...s} />}
      {tab === "tampering" && <Tampering {...s} />}
      <More total={listed} />
      <HowCounted />
    </div>
  );
}

function HowCounted() {
  return (
    <details className="text-muted-foreground text-sm">
      <summary className="hover:text-foreground cursor-pointer">How the score is counted</summary>
      <div className="mt-2 max-w-3xl space-y-2">
        <p>
          Night driving, continuous driving, phone use and no seat belt are the golden rules: 5 points each. Fatigue, overspeeding and abnormal behaviour give 3,
          distraction and smoking 1. The points per vehicle a month become a score from 0 to 100. How the vehicle did in earlier months counts for one fifth.
        </p>
        <p>Under 50 is compliant, 50 to 79 moderate, 80 and more risky. Tampering has a score of its own. Alerts marked false on Safety alerts are not counted.</p>
        <p>Safety alerts uses other points (high 5, medium 2, low 1), so its totals differ from the scores here.</p>
      </div>
    </details>
  );
}
