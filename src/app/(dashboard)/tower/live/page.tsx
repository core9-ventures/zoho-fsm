import type { Metadata } from "next";
import Link from "next/link";
import { MAX_ROWS, More, one, PausedNote, Pills, STATE, time, TONE, type SP } from "../tower-bits";
import { LiveCameras } from "./live-cameras";
import { SearchInput } from "@/components/data-table/search-input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { explain } from "@/lib/explain";
import { isPaused } from "@/lib/paused";
import { inHealthTab, livePicturesReady, towerService, towerView, type TowerVehicleRow } from "@/modules/tower";

export const metadata: Metadata = { title: "Live video" };
export const dynamic = "force-dynamic";

const online = (v: TowerVehicleRow) => inHealthTab(v, "online");
const seen = (v: TowerVehicleRow) => v.tower?.lastSeenAt?.getTime() ?? 0;
/** The register is read every hour, so a vehicle of two hours ago has most likely stopped sending. */
const away = (v: TowerVehicleRow) => Date.now() - seen(v) > 2 * 3_600_000;
const lastOnline = (v: TowerVehicleRow) =>
  v.tower?.lastSeenAt ? `Last online ${time(v.tower.lastSeenAt)}` : v.state === "OFFLINE" ? "Never online" : "Last online not known";

export default async function TowerLivePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/tower/live");
  const db = dbFor(user);
  const search = one(sp.search).trim();
  const { filter, client, clients } = await towerView(db, user, one(sp.customer));
  // Searched here and not in the database: the open vehicle stays open while someone searches for the next one.
  const rows = (await towerService.health(db, user, filter)).filter((v) => v.state !== "OUT");
  const words = search.toLowerCase();
  const list = rows
    .filter((v) => !words || [v.plate, v.transporter].some((x) => x?.toLowerCase().includes(words)))
    .sort((a, b) => Number(online(b)) - Number(online(a)) || seen(b) - seen(a));

  const wanted = one(sp.vehicle);
  const vehicle = rows.find((v) => v.id === wanted);
  const connected = livePicturesReady();
  const ready = connected && !(await isPaused("live-video"));
  const link = (over: Record<string, string>) => {
    const all = { customer: clients.length ? (client?.id ?? "") : "", search, vehicle: vehicle?.id ?? "", ...over };
    return `/tower/live?${new URLSearchParams(Object.entries(all).filter(([, v]) => v))}`;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Live video</h1>
        <p className="text-muted-foreground text-sm">Pick a vehicle and watch its cameras live. Vehicles that are online come first.</p>
      </div>
      <PausedNote fn="live-video" />
      {!connected && (
        <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${TONE.amber}`}>
          Live video does not work yet, because Hetu is not connected. An admin can connect it in Settings, Connections.
        </p>
      )}
      <Pills
        label="Client"
        items={clients.map((c) => ({ label: c.shortName ?? c.name, href: link({ customer: c.id, vehicle: "" }), on: client?.id === c.id }))}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="space-y-2">
          <SearchInput placeholder="Search vehicle or transporter" />
          <Card className="gap-0 overflow-hidden p-0">
            <nav aria-label="Vehicles to watch" className="max-h-[65vh] divide-y overflow-y-auto">
              {list.length === 0 && (
                <p className="text-muted-foreground px-3 py-10 text-center text-sm">
                  {search ? "Nothing matches the search." : "No vehicles to show for this client."}
                </p>
              )}
              {list.slice(0, MAX_ROWS).map((v) => (
                <Link
                  key={v.id}
                  href={link({ vehicle: v.id })}
                  prefetch={false}
                  aria-current={v.id === vehicle?.id ? "true" : undefined}
                  className={`flex items-start justify-between gap-2 px-3 py-2 text-sm transition-colors ${
                    v.id === vehicle?.id ? "bg-primary/15" : "hover:bg-accent"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{v.plate}</span>
                    {v.transporter && <span className="text-muted-foreground block truncate text-xs">{v.transporter}</span>}
                    <span className="text-muted-foreground block text-xs">{lastOnline(v)}</span>
                  </span>
                  <State v={v} />
                </Link>
              ))}
            </nav>
          </Card>
          <More total={list.length} />
        </div>
        {/* On a phone the open vehicle comes before the list. */}
        <Card className={`gap-4 p-4 ${wanted ? "order-first lg:order-none" : ""}`}>
          {vehicle ? (
            <>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold">{vehicle.plate}</h2>
                  <State v={vehicle} />
                </div>
                <p className="text-muted-foreground text-sm">{[vehicle.transporter, lastOnline(vehicle)].filter(Boolean).join(" · ")}</p>
              </div>
              {(away(vehicle) || vehicle.state === "NOT_FOUND") && (
                <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${TONE.amber}`}>
                  This vehicle does not seem to be online. You can still try, but its cameras may not answer.
                </p>
              )}
              <LiveCameras key={vehicle.id} vehicleId={vehicle.id} ready={ready} />
            </>
          ) : (
            <p className="text-muted-foreground py-10 text-center text-sm">
              {wanted ? "This vehicle is not in the list. It may belong to another client, or it is out of use." : "Pick a vehicle to see its cameras."}
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

function State({ v }: { v: TowerVehicleRow }) {
  return (
    <Badge variant="outline" className={`shrink-0 ${STATE[v.state][1]}`} {...explain("monitoring", v.state)}>
      {STATE[v.state][0]}
    </Badge>
  );
}
