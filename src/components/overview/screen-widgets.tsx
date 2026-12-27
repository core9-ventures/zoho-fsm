"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { ChartPanel, CounterGrid, ListPanel } from "./dash-parts";
import { ExcelLink } from "./excel-link";
import { Skeleton } from "@/components/ui/skeleton";
import { placeOf, type MenuModule } from "@/lib/modules";
import type { Chart, Dash } from "@/modules/overview/overview.types";

/** `scope`: who is looking at which client and fleets, so kept numbers are never shown for another one. */
type Frame = { menu: MenuModule[]; on: boolean; scope: string; /** The page's Excel button goes on its own counter line. */ excel?: string };
const FrameContext = createContext<Frame>({ menu: [], on: false, scope: "" });
export const WidgetFrame = FrameContext.Provider;

type Answer = { dash: Dash; scope: string };
/** The last numbers per sub-module: its other tabs show them at once while new ones are read. */
const kept = new Map<string, Answer>();

const hasData = (c: Chart) => (c.kind === "share" ? c.parts : c.rows).some((r) => r.value > 0);

/**
 * The counters and widgets of a sub-module, on its own screen. The first tab carries the charts too; the other tabs
 * only the counters. Read apart from the page, so a search or filter never waits for them. Field and gate staff get none.
 * `counters={false}`: the screen has counters of its own. `line`: one thin line, for a screen without room (the chat).
 */
export function ScreenWidgets({ counters = true, line = false }: { counters?: boolean; line?: boolean }) {
  const { menu, on, scope, excel } = useContext(FrameContext);
  const pathname = usePathname();
  const place = placeOf(menu, pathname);
  const key = on && place?.page.key && place.tab.href === pathname ? place.page.key : null;
  const charts = !line && !!place && place.page.tabs[0].href === pathname;
  if (!key || (!counters && !charts)) return null;
  return <Widgets key={`${scope}|${key}`} id={key} cacheKey={`${scope}|${key}`} counters={counters} charts={charts} line={line} excel={excel} />;
}

function Widgets({ id, cacheKey, counters, charts, line, excel }: { excel?: string; id: string; cacheKey: string; counters: boolean; charts: boolean; line: boolean }) {
  const [answer, setAnswer] = useState<Answer | null>(() => kept.get(cacheKey) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    fetch(`/api/v1/overview?page=${encodeURIComponent(id)}`, { signal: stop.signal })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok || !body.data) throw new Error(body.message);
        kept.set(cacheKey, body.data);
        setAnswer(body.data);
        setFailed(false);
      })
      .catch(() => {
        if (!stop.signal.aborted) setFailed(true);
      });
    return () => stop.abort();
  }, [id, cacheKey]);

  if (failed && !answer)
    return (
      <p role="status" className="text-muted-foreground px-1 text-sm">
        The counters could not be read just now. The list below still works.
      </p>
    );

  if (line)
    return (
      <div aria-label="Counters" className="bg-background flex min-h-10 shrink-0 gap-x-6 overflow-x-auto border-b px-4 py-2 text-sm whitespace-nowrap">
        {answer?.dash.counters.map((c) => (
          <span key={c.label} title={c.hint} className="text-muted-foreground">
            {c.label} <b className="text-foreground tabular-nums">{c.value.toLocaleString()}</b>
          </span>
        ))}
        {excel && <ExcelLink page={excel} className="ml-auto h-6" />}
      </div>
    );

  if (!answer)
    return (
      <div aria-label="Reading the counters" className="@container space-y-3">
        {counters && (
          <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
        )}
        {charts && <Skeleton className="h-64 rounded-xl" />}
      </div>
    );

  const { dash } = answer;
  const shown = charts ? dash.charts.filter(hasData).slice(0, dash.list ? 2 : 3) : [];
  const list = charts && dash.list && (shown.length || dash.list.rows.length) ? dash.list : null;
  if (!counters && !shown.length && !list && !dash.note) return null;
  const panel = "w-[85%] shrink-0 snap-start @3xl:w-auto";
  return (
    <section aria-label="Counters and charts" className="@container space-y-3">
      {dash.note && <p className="text-muted-foreground text-sm">{dash.note}</p>}
      {counters && <CounterGrid items={dash.counters} />}
      {(shown.length > 0 || list) && (
        // On a narrow screen the charts stand in one row to swipe, so the list below stays near.
        <div
          className="flex snap-x gap-3 overflow-x-auto @3xl:grid @3xl:grid-cols-[repeat(var(--panels),minmax(0,1fr))] @3xl:overflow-visible"
          style={{ "--panels": shown.length + (list ? 1 : 0) } as React.CSSProperties}
        >
          {shown.map((c) => (
            <div key={c.title} className={panel}>
              <ChartPanel chart={c.kind === "bars" ? { ...c, rows: c.rows.slice(0, 5) } : c} />
            </div>
          ))}
          {list && (
            <div className={panel}>
              <ListPanel list={{ ...list, rows: list.rows.slice(0, 4) }} />
            </div>
          )}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Counted for: {typeof dash.whole === "string" ? dash.whole : (!dash.whole && answer.scope) || "All clients"}
      </p>
    </section>
  );
}
