import type { Metadata } from "next";
import Link from "next/link";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { Kpi, LinkTabs, PageHeader, urlWith } from "@/components/ds/domain/widgets";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/lib/ds/format";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { systemDb } from "@/lib/ds/db";
import { formatIn } from "@/lib/ds/tz";
import { addDays } from "@/modules/ds/fleet/derive";
import { toActivity, type ActivityItem } from "@/modules/ds/audit";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Activity log" };

const PATH = "/ds/activity";
const AREAS = ["Vehicle", "Device", "Record", "Import", "Config", "Transporter", "Dataset", "Invoice", "Correction"];

/** Activity log (legacy activity.js): everything people changed in the portal, newest first. */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  const tz = user.client.timeZone;
  const db = dbFor(user);
  const rows = await db.auditLog.findMany({
    // "Last run" summaries of the hourly Zoho check and of imports were logged here before they were made silent; they
    // are not something a person changed, so the older ones stay out of the list too.
    where: { NOT: { entityType: "ClientSetting", after: { path: ["key"], string_ends_with: "_last" } } },
    orderBy: { createdAt: "desc" },
    take: 5000,
  });
  // Names of people (User is global, read in system context for display only).
  const ids = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
  const people = ids.length
    ? await systemDb("activity-names").user.findMany({
        where: { id: { in: ids } },
        select: { id: true, fullName: true },
      })
    : [];
  const names = new Map(people.map((p) => [p.id, p.fullName]));
  const all = rows.map((r) => toActivity(r, names)).filter((a) => a.area !== "Session");

  const dayOf = (a: ActivityItem) => formatIn(a.at, tz, "yyyy-MM-dd");
  const today = formatIn(new Date(), tz, "yyyy-MM-dd");
  const weekAgo = addDays(today, -7);
  const f = {
    tab: sp(params, "tab") || "recent",
    q: sp(params, "search").toLowerCase(),
    area: sp(params, "area"),
    who: sp(params, "who"),
    from: sp(params, "from"),
    to: sp(params, "to"),
  };
  const list = all.filter(
    (a) =>
      (!f.area || a.area === f.area) &&
      (!f.who || a.who === f.who) &&
      (!f.from || dayOf(a) >= f.from) &&
      (!f.to || dayOf(a) <= f.to) &&
      (!f.q ||
        `${a.who} ${a.label} ${a.action} ${a.reason} ${a.changes.map((c) => `${c.field} ${c.from} ${c.to}`).join(" ")}`
          .toLowerCase()
          .includes(f.q)),
  );
  const whoOptions = [...new Set(all.map((a) => a.who))].sort().map((w) => ({ value: w, label: w }));

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={`Core9 Field Operations · ${user.client.name}`}
        title="Activity log"
        note="Who changed what, and when."
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Changes today"
          value={all.filter((a) => dayOf(a) === today).length}
          hint="Across all modules"
          href={urlWith(PATH, { from: today, to: today })}
        />
        <Kpi
          label="Last 7 days"
          value={all.filter((a) => dayOf(a) >= weekAgo).length}
          hint="Changes recorded"
          href={urlWith(PATH, { from: weekAgo, to: today })}
        />
        <Kpi
          label="People active"
          value={new Set(all.filter((a) => dayOf(a) >= weekAgo).map((a) => a.who)).size}
          hint="In the last 7 days"
        />
        <Kpi label="All changes" value={all.length} hint="Since the portal started" href={PATH} />
      </div>
      <ScreenWidgets counters={false} />
      <LinkTabs
        tabs={[
          { key: "recent", label: "Recent activity" },
          { key: "trail", label: "Audit trail" },
        ]}
        current={f.tab}
        hrefFor={(k) =>
          urlWith(PATH, {
            tab: k === "recent" ? "" : k,
            search: sp(params, "search"),
            area: f.area,
            who: f.who,
            from: f.from,
            to: f.to,
          })
        }
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="sm:w-80">
          <SearchInput placeholder="Search user, record, action, field or reason" />
        </div>
        <UrlSelect
          param="area"
          label="Area"
          allLabel="All areas"
          options={AREAS.map((a) => ({ value: a, label: a }))}
        />
        <UrlSelect param="who" label="Person" allLabel="All people" options={whoOptions} />
        <form action={PATH} className="flex items-center gap-1 text-sm">
          {Object.entries(params).map(([k, v]) =>
            typeof v === "string" && !["from", "to", "page"].includes(k) ? (
              <input key={k} type="hidden" name={k} value={v} />
            ) : null,
          )}
          <input
            type="date"
            name="from"
            defaultValue={f.from}
            className="bg-background h-9 rounded-md border px-2"
            aria-label="From"
          />
          <input
            type="date"
            name="to"
            defaultValue={f.to}
            className="bg-background h-9 rounded-md border px-2"
            aria-label="To"
          />
          <button className="h-9 rounded-md border px-3">Apply</button>
        </form>
        <span className="text-muted-foreground text-xs sm:ml-auto">
          {list.length} of {all.length}
        </span>
      </div>

      {!list.length ? (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">
          Every change made in the portal appears here with the person, time and reason. Nothing matches these filters
          yet.
        </p>
      ) : f.tab === "trail" ? (
        <Card className="py-0">
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  {["When", "User", "Area", "Record", "Action", "Changes", "Reason", "Device"].map((h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.slice(0, 1000).map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-xs whitespace-nowrap">{formatIn(a.at, tz)}</TableCell>
                    <TableCell>{a.who}</TableCell>
                    <TableCell>{a.area}</TableCell>
                    <TableCell>
                      {a.href ? (
                        <Link href={a.href} className="hover:underline">
                          {a.label}
                        </Link>
                      ) : (
                        a.label
                      )}
                    </TableCell>
                    <TableCell>{a.action}</TableCell>
                    <TableCell className="min-w-56 whitespace-normal">
                      <Changes changes={a.changes} max={8} />
                    </TableCell>
                    <TableCell className="text-muted-foreground min-w-40 whitespace-normal">
                      {a.reason || "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">{a.device}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <Recent list={list.slice(0, 400)} today={today} tz={tz} dayOf={dayOf} />
      )}
      <p className="text-muted-foreground text-xs">
        Records are never deleted: archiving hides them from lists and keeps the full history. Each entry keeps the
        previous value, new value, person, time and reason.
      </p>
    </div>
  );
}

function Changes({ changes, max }: { changes: ActivityItem["changes"]; max: number }) {
  if (!changes.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="space-y-0.5 text-xs">
      {changes.slice(0, max).map((c, i) => (
        <div key={i}>
          <b>{c.field}</b>: <del className="text-red-600/80">{c.from.slice(0, 60) || "∅"}</del> →{" "}
          <ins className="text-emerald-700 no-underline dark:text-emerald-400">{c.to.slice(0, 60) || "∅"}</ins>
        </div>
      ))}
      {changes.length > max && <div className="text-muted-foreground">+{changes.length - max} more</div>}
    </div>
  );
}

function Recent({
  list,
  today,
  tz,
  dayOf,
}: {
  list: ActivityItem[];
  today: string;
  tz: string;
  dayOf: (a: ActivityItem) => string;
}) {
  const byDay: Record<string, ActivityItem[]> = {};
  for (const a of list) (byDay[dayOf(a)] ??= []).push(a);
  return (
    <div className="space-y-4">
      {Object.entries(byDay).map(([d, items]) => (
        <section key={d} className="space-y-2">
          <h2 className="text-sm font-medium">
            {d === today ? "Today" : d === addDays(today, -1) ? "Yesterday" : formatDay(d)}{" "}
            <span className="text-muted-foreground font-normal">
              · {items.length} change{items.length > 1 ? "s" : ""}
            </span>
          </h2>
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {items.map((a) => (
                <div key={a.id} className="flex gap-3 px-4 py-2 text-sm">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div>
                      <b>{a.who}</b> <span className="text-muted-foreground">{a.action}</span> ·{" "}
                      {a.href ? (
                        <Link href={a.href} className="hover:underline">
                          {a.label}
                        </Link>
                      ) : (
                        a.label
                      )}{" "}
                      <Badge variant="outline">{a.area}</Badge>
                    </div>
                    <Changes changes={a.changes} max={3} />
                    {a.reason && <div className="text-muted-foreground text-xs">Reason: {a.reason}</div>}
                  </div>
                  <span className="text-muted-foreground text-xs whitespace-nowrap">{formatIn(a.at, tz, "HH:mm")}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>
      ))}
    </div>
  );
}
