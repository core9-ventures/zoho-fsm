import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert, ShieldCheck, TriangleAlert, Truck } from "lucide-react";
import { AutoRefresh } from "./refresh-button";
import { ClickableRow } from "../../installations/clickable-row";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import {
  alarmLabel,
  ND_TAMPER_TYPES,
  ndService,
  ndSourceIsLive,
  siteName,
  vehicleKey,
  type NdSite,
} from "@/modules/nd";

export const metadata: Metadata = { title: "Tamper watch · ND" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** A warning counts as new for this long after its alert. */
const NEW_MINUTES = 30;
/** The page reads DriveSense again this often while it is open (the alerts are kept for 2 minutes). */
const REFRESH_SECONDS = 120;

/** A Pakistan time "YYYY-MM-DD HH:mm:ss" as a Date (Pakistan is UTC+5 all year). */
const pkDate = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`);

/** "21 Dec, 14:05". */
function short(s: string | null) {
  if (!s) return "—";
  return pkDate(s).toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "25 min ago", "3 h ago", "2 days ago". */
function ago(s: string) {
  const min = Math.max(0, Math.round((Date.now() - pkDate(s).getTime()) / 60_000));
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

export default async function NdTamperPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/nd/tamper");
  const db = dbFor(user);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const site = one("site") || undefined;
  const picked = one("vehicle");
  const onlyAlerts = one("only") === "alerts";
  const search = one("search").toLowerCase();
  const tab = one("tab") === "trips" ? "trips" : "warnings";

  const [sites, watch] = await Promise.all([
    ndService.sites(db, user).catch((): NdSite[] => []),
    ndService.tamperWatch(db, user, site),
  ]);
  const live = ndSourceIsLive();

  const matches = (t: (typeof watch.trips)[number]) =>
    !search || [t.vehicleNo, t.transporter, t.deviceId, t.poNo ?? ""].some((v) => v.toLowerCase().includes(search));
  const shown = watch.trips.filter((t) => matches(t) && (!onlyAlerts || t.alerts.length > 0));
  const withAlerts = watch.trips.filter((t) => t.alerts.length > 0);
  const allAlerts = watch.trips.flatMap((t) => t.alerts);
  const marked = allAlerts.filter((a) => a.markedTampered).length;
  const pickedTrip = picked ? watch.trips.find((t) => vehicleKey(t.vehicleNo) === vehicleKey(picked)) : undefined;
  const alertRows = (pickedTrip ? pickedTrip.alerts : shown.flatMap((t) => t.alerts)).sort((a, b) =>
    b.at.localeCompare(a.at),
  );

  const linkWith = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string") next.set(k, v);
    for (const [k, v] of Object.entries(patch)) v === null ? next.delete(k) : next.set(k, v);
    const s = next.toString();
    return `/nd/tamper${s ? `?${s}` : ""}`;
  };

  const cards = [
    {
      label: "Trips in progress",
      value: watch.trips.length,
      href: linkWith({ tab: "trips", only: null, vehicle: null }),
      active: !onlyAlerts,
      tone: "",
    },
    {
      label: "Vehicles with tamper alerts",
      value: withAlerts.length,
      href: linkWith({ tab: "trips", only: "alerts", vehicle: null }),
      active: onlyAlerts,
      tone: withAlerts.length ? "text-red-600" : "text-emerald-600",
    },
    {
      label: "Tamper alerts",
      value: allAlerts.length,
      href: null,
      active: false,
      tone: allAlerts.length ? "text-amber-600" : "",
    },
    {
      label: "Marked tampered by the team",
      value: marked,
      href: null,
      active: false,
      tone: marked ? "text-purple-600" : "",
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tamper watch</h1>
          <p className="text-muted-foreground text-sm">
            Vehicles on a trip in progress and their tamper alerts since the trip started (at most the last 3 days).
            Every vehicle with a probe occlusion or driver anomaly alert shows under Warnings.{" "}
            {live ? "Trips and alerts come from DriveSense." : "Dummy data until DriveSense is set up."}
          </p>
        </div>
        <AutoRefresh everySeconds={REFRESH_SECONDS} checkedAt={new Date().toISOString()} />
      </div>

      <p className="text-muted-foreground text-sm">
        Tamper alerts:{" "}
        <span className="text-foreground font-medium">{ND_TAMPER_TYPES.map((t) => alarmLabel(t)).join(" and ")}</span>.
      </p>

      {watch.error && (
        <p
          role="alert"
          className="border-destructive/40 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-sm"
        >
          {watch.error} The list may be incomplete. Try Refresh in a minute.
        </p>
      )}

      <nav aria-label="Tamper watch tabs" className="flex gap-1 border-b">
        {[
          { key: "warnings", label: "Warnings", count: withAlerts.length, icon: TriangleAlert },
          { key: "trips", label: "Trips and alerts", count: watch.trips.length, icon: Truck },
        ].map((x) => {
          const on = tab === x.key;
          return (
            <Link
              key={x.key}
              href={linkWith({ tab: x.key === "warnings" ? null : x.key, vehicle: null })}
              aria-current={on ? "page" : undefined}
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                on ? "border-primary text-foreground" : "text-muted-foreground hover:text-foreground border-transparent"
              }`}
            >
              <x.icon className={`size-4 ${x.key === "warnings" && x.count ? "text-red-600" : ""}`} />
              {x.label}
              <span
                className={`rounded-full px-1.5 text-xs tabular-nums ${
                  x.key === "warnings" && x.count ? "bg-red-600 text-white" : "bg-muted text-muted-foreground"
                }`}
              >
                {x.count}
              </span>
            </Link>
          );
        })}
      </nav>

      {tab === "warnings" && (
        <section aria-label="Warnings" className="space-y-2">
          {withAlerts.length === 0 && watch.error ? (
            <div className="text-muted-foreground flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <TriangleAlert className="size-4 shrink-0" />
              Warnings could not be checked because DriveSense did not answer. The page tries again by itself.
            </div>
          ) : withAlerts.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">
              <ShieldCheck className="size-4 shrink-0" />
              No warnings. No vehicle on a trip has a probe occlusion or driver anomaly alert.
            </div>
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {withAlerts.map((t) => {
                const latest = t.alerts[0];
                const fresh = Date.now() - pkDate(latest.at).getTime() < NEW_MINUTES * 60_000;
                const byType = ND_TAMPER_TYPES.map((type) => ({
                  type,
                  n: t.alerts.filter((a) => a.alarmType === type).length,
                })).filter((x) => x.n);
                const confirmed = t.alerts.some((a) => a.markedTampered);
                return (
                  <li key={t.vehicleNo}>
                    <Link
                      href={`${linkWith({ tab: "trips", vehicle: t.vehicleNo })}#alerts`}
                      className={`flex gap-3 rounded-lg border p-3 transition-colors hover:bg-red-500/10 ${
                        fresh ? "border-red-500 bg-red-500/10 ring-1 ring-red-500/40" : "border-red-500/40 bg-red-500/5"
                      }`}
                    >
                      <ShieldAlert className={`mt-0.5 size-5 shrink-0 text-red-600 ${fresh ? "animate-pulse" : ""}`} />
                      <div className="min-w-0 flex-1 space-y-1 text-sm">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{t.vehicleNo}</span>
                          <span className="text-red-700 dark:text-red-300">{latest.name}</span>
                          {fresh && <Badge className="bg-red-600 text-white hover:bg-red-600">New</Badge>}
                          {confirmed && (
                            <Badge
                              variant="outline"
                              className="border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300"
                            >
                              Marked tampered
                            </Badge>
                          )}
                        </p>
                        <p className="text-muted-foreground">
                          Latest {short(latest.at)} ({ago(latest.at)}) ·{" "}
                          {byType.map((x) => `${alarmLabel(x.type)} × ${x.n}`).join(", ")} on this trip
                        </p>
                        <p className="text-muted-foreground truncate">
                          {siteName(t.site)} · {t.transporter}
                          {latest.location ? ` · ${latest.location}` : ""}
                        </p>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {tab === "trips" && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Counts">
            {cards.map((c) => {
              const body = (
                <>
                  <p className="text-muted-foreground truncate text-xs">{c.label}</p>
                  <p className={`text-xl font-semibold tabular-nums ${c.tone}`}>{c.value.toLocaleString()}</p>
                </>
              );
              const cls = `bg-card rounded-lg border px-3 py-2 ${c.active ? "border-primary ring-primary/30 ring-1" : ""}`;
              return c.href ? (
                <Link key={c.label} href={c.href} className={`${cls} hover:border-primary/60 transition-colors`}>
                  {body}
                </Link>
              ) : (
                <div key={c.label} className={cls}>
                  {body}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <SearchInput placeholder="Search vehicle, transporter, device, PO" />
            {sites.length > 1 && (
              <UrlSelect
                param="site"
                label="Plant"
                allLabel="All plants"
                options={sites.map((s) => ({ value: s.code, label: s.name }))}
              />
            )}
          </div>

          <Card className="overflow-hidden p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Vehicle</TableHead>
                  <TableHead className="hidden md:table-cell">Plant</TableHead>
                  <TableHead className="hidden md:table-cell">Transporter</TableHead>
                  <TableHead className="hidden lg:table-cell">Trip started</TableHead>
                  <TableHead>Tamper alerts</TableHead>
                  <TableHead className="hidden sm:table-cell">Latest alert</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-muted-foreground py-10 text-center">
                      {watch.trips.length === 0
                        ? "No trips in progress right now."
                        : onlyAlerts
                          ? "No vehicle on a trip has tamper alerts."
                          : "No trip matches the search."}
                    </TableCell>
                  </TableRow>
                ) : (
                  shown.map((t) => {
                    const counts = new Map<string, number>();
                    for (const a of t.alerts) counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
                    const active = pickedTrip?.vehicleNo === t.vehicleNo;
                    return (
                      <ClickableRow
                        key={t.vehicleNo}
                        href={`${linkWith({ vehicle: active ? null : t.vehicleNo })}#alerts`}
                      >
                        <TableCell className={active ? "bg-primary/5" : ""}>
                          <p className="font-medium">{t.vehicleNo}</p>
                          <p className="text-muted-foreground text-xs">
                            {t.poNo ? `PO ${t.poNo} · ` : ""}Device {t.deviceId}
                          </p>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">{siteName(t.site)}</TableCell>
                        <TableCell className="hidden md:table-cell">{t.transporter}</TableCell>
                        <TableCell className="hidden whitespace-nowrap lg:table-cell">{short(t.startedAt)}</TableCell>
                        <TableCell>
                          {t.alerts.length === 0 ? (
                            <span className="inline-flex items-center gap-1 text-sm text-emerald-600">
                              <ShieldCheck className="size-4" /> None
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {[...counts].map(([name, n]) => (
                                <Badge
                                  key={name}
                                  variant="outline"
                                  className="border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
                                >
                                  <ShieldAlert className="size-3" /> {name} × {n}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap sm:table-cell">
                          {t.alerts[0] ? (
                            <>
                              <p>{short(t.alerts[0].at)}</p>
                              <p className="text-muted-foreground text-xs">{ago(t.alerts[0].at)}</p>
                            </>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      </ClickableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </Card>

          <Card id="alerts" className="scroll-mt-4">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">
                {pickedTrip ? `Tamper alerts of ${pickedTrip.vehicleNo}` : "All tamper alerts"} ({alertRows.length})
              </CardTitle>
              {pickedTrip && (
                <Link href={linkWith({ vehicle: null })} className="text-sm underline underline-offset-2">
                  Show all vehicles
                </Link>
              )}
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Vehicle</TableHead>
                    <TableHead>Alert</TableHead>
                    <TableHead className="hidden sm:table-cell">Team check</TableHead>
                    <TableHead className="hidden lg:table-cell">Location</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {alertRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-muted-foreground py-8 text-center">
                        No tamper alerts.
                      </TableCell>
                    </TableRow>
                  ) : (
                    alertRows.map((a) => (
                      <TableRow key={a.alarmNo}>
                        <TableCell className="whitespace-nowrap">
                          <p>{short(a.at)}</p>
                          <p className="text-muted-foreground text-xs">{ago(a.at)}</p>
                        </TableCell>
                        <TableCell className="font-medium">{a.vehicleNo}</TableCell>
                        <TableCell>{a.name}</TableCell>
                        <TableCell className="hidden sm:table-cell">
                          {a.markedTampered ? (
                            <Badge
                              variant="outline"
                              className="border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300"
                            >
                              Marked tampered
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-sm">Not marked</span>
                          )}
                        </TableCell>
                        <TableCell
                          className="text-muted-foreground hidden max-w-xs truncate lg:table-cell"
                          title={a.location ?? undefined}
                        >
                          {a.location ?? "—"}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
