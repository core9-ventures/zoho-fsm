import { useState } from "react";
import { dsApi } from "../../api";
import { useAsync } from "../../data/useAsync";
import { Button, LoadError, Spinner } from "../../ui/kit";
import { PageHeader } from "../../ui/parts";
import { DsBar, DsTileCard, useDs } from "./dsShared";

/** DriveSense dashboard: the six numbers managers need first, the rest under "More numbers" (as on the website). */
export function DsDashboard() {
  const { version, me } = useDs();
  const [more, setMore] = useState(false);
  const { data, error, loading, reload } = useAsync(() => dsApi.dashboard(), [version]);

  return (
    <div className="space-y-4">
      <PageHeader title="DriveSense" subtitle={data ? `${me?.client.name ?? ""} · ${data.quarter}` : undefined} />
      <DsBar />
      {!data ? (
        loading ? (
          <Spinner />
        ) : error ? (
          <LoadError error={error} onRetry={() => void reload()} />
        ) : null
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {data.main.map((t) => (
              <DsTileCard key={t.key} label={t.label} value={t.value} hint={t.hint} to={t.to} tone={t.tone} />
            ))}
          </div>
          {data.more.length > 0 &&
            (more ? (
              <div className="grid grid-cols-2 gap-2">
                {data.more.map((t) => (
                  <DsTileCard key={t.key} label={t.label} value={t.value} hint={t.hint} to={t.to} tone={t.tone} />
                ))}
              </div>
            ) : (
              <Button variant="outline" className="w-full" onClick={() => setMore(true)}>
                More numbers ({data.more.length})
              </Button>
            ))}
        </>
      )}
    </div>
  );
}
