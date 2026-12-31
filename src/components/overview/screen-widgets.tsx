"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { ChartPanel, CounterGrid, ListPanel } from "./dash-parts";
import { ExcelLink } from "./excel-link";
import { CounterLink } from "@/components/domain/counter-link";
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

/** Said only when the numbers are of more than the client picked at the top. */
/** The window event a screen sends when its counters should be read again. */
export const COUNT_AGAIN = "core9:count-again";

const covers = (whole: true | string) => (typeof whole === "string" ? `Counted for: ${whole}` : "Counted for all clients, not only the open one");

const hasData = (c: Chart) => (c.kind === "share" ? c.parts : c.rows).some((r) => r.value > 0);

/**
 * The counters and widgets of a sub-module, on its own screen. The first tab carries the charts too; the other tabs
 * only one line of numbers. Read apart from the page, so a search or filter never waits for them. Field and gate staff get none.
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
  const [turn, setTurn] = useState(0);

  // Something on this screen changed what is counted (pictures added or deleted): count again.
  useEffect(() => {
    const again = () => setTurn((n) => n + 1);
    window.addEventListener(COUNT_AGAIN, again);
    return () => window.removeEventListener(COUNT_AGAIN, again);
  }, []);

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
  }, [id, cacheKey, turn]);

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
          <Skeleton className={charts ? "h-24 rounded-xl" : "h-5 max-w-xl"} />
        )}
        {charts && <Skeleton className="h-64 rounded-xl" />}
      </div>
    );

  const { dash } = answer;
  const shown = charts ? dash.charts.filter(hasData).slice(0, dash.list ? 2 : 3) : [];
  const list = charts && dash.list && (shown.length || dash.list.rows.length) ? dash.list : null;
  if (!counters && !shown.length && !list && !dash.note) return null;
  if (!charts)
    return (
      <p aria-label="Counters" className="text-muted-foreground flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
        {dash.counters.map((c) => {
          const body = (
            <>
              {c.label} <b className="text-foreground tabular-nums">{c.value.toLocaleString()}</b>
            </>
          );
          return c.href ? (
            <CounterLink key={c.label} href={c.href} title={c.hint} className="hover:text-foreground hover:bg-accent rounded-full px-2.5 py-1">
              {body}
            </CounterLink>
          ) : (
            <span key={c.label} title={c.hint} className="px-2.5 py-1">
              {body}
            </span>
          );
        })}
        {dash.whole && <span className="text-xs leading-5">{covers(dash.whole)}</span>}
      </p>
    );
  const panel = "w-[85%] shrink-0 snap-start @lg:w-auto";
  return (
    <section aria-label="Counters and charts" className="@container space-y-3">
      {dash.note && <p className="text-muted-foreground text-sm">{dash.note}</p>}
      {counters && <CounterGrid items={dash.counters} />}
      {(shown.length > 0 || list) && (
        // On a narrow screen the charts stand in one row to swipe, so the list below stays near.
        <div
          className="flex snap-x gap-3 overflow-x-auto @lg:grid @lg:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] @lg:overflow-visible"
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
      {dash.whole && <p className="text-muted-foreground text-xs">{covers(dash.whole)}</p>}
    </section>
  );
}
