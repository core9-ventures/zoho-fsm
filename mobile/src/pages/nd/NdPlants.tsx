import { ChevronRight, Info } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { useAsync } from "../../data/useAsync";
import { LoadError, Spinner } from "../../ui/kit";
import { PageHeader } from "../../ui/parts";
import { badgeColour, initials, loadNdOptions, splitSite } from "./ndShared";

/** ND chat: the plants. Gate staff with one plant go straight into its chat. */
export function NdPlants() {
  const { data, error, loading, reload } = useAsync(() => loadNdOptions(true));

  if (loading && !data) return <Spinner />;
  if (error && !data) return <LoadError error={error} onRetry={() => void reload()} />;
  if (!data) return null;
  if (data.sites.length === 1) return <Navigate to={`/nd/chat/${encodeURIComponent(data.sites[0].code)}`} replace />;

  return (
    <div className="space-y-4">
      <PageHeader title="ND chat" subtitle="ND technicians, the Core9 team and the bot, one chat per plant." />
      {data.error && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{data.error}</p>}
      {data.sites.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm">No plants to show.</p>
      ) : (
        <ul className="bg-card divide-y overflow-hidden rounded-xl border">
          {data.sites.map((s) => {
            const { name, code } = splitSite(s.name);
            const count = data.counts[s.code] ?? 0;
            return (
              <li key={s.code}>
                <Link to={`/nd/chat/${encodeURIComponent(s.code)}`} className="active:bg-muted/60 flex items-center gap-3 px-3 py-3">
                  <span className={`flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${badgeColour(s.code)}`}>
                    {initials(name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{name}</span>
                    <span className="text-muted-foreground block truncate text-xs">Plant {code ?? s.code}</span>
                  </span>
                  {count > 0 && (
                    <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white" aria-label={`${count} messages in the last 24 hours`}>
                      {count}
                    </span>
                  )}
                  <ChevronRight className="text-muted-foreground size-4" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-muted-foreground flex gap-2 text-xs">
        <Info className="size-4 shrink-0" />
        Send a vehicle number with the Bilty photo, or a screenshot of the iVehicle main screen, to start a test. Send
        &quot;check again&quot; or &quot;dobara&quot; after a fix.
      </p>
    </div>
  );
}
