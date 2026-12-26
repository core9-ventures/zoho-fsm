import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { ChartPanel, ChartView, CounterGrid, ListPanel } from "./dash-parts";
import { PageHeader } from "@/components/ds/domain/widgets";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { mergedKeys } from "@/lib/ds/merged-pages";
import { DS_FSM_ROLES } from "@/lib/ds/roles";
import { getDsShell } from "@/lib/ds/shell";
import { logger } from "@/lib/logger";
import { menuOf } from "@/lib/menu";
import { overviewHref, placeOf, type MenuPage } from "@/lib/modules";
import { hasPermission } from "@/lib/permissions";
import { dashOf, type Dash, type OverviewContext } from "@/modules/overview";

export const dynamic = "force-dynamic";

type Params = Promise<{ module: string; page?: string[] }>;

/** This person's own menu decides which dashboards exist for them and which numbers are on them. */
const access = cache(async () => {
  const user = await requireUser();
  const dsAllowed = DS_FSM_ROLES.includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, "ds:view"));
  const [shell, ds] = dsAllowed ? await Promise.all([getDsShell(mergedKeys(user)), getDsUser().catch(() => null)]) : [null, null];
  const menu = menuOf(user, shell);
  const pages = new Set(menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href))));
  const context: OverviewContext = { user, ds, open: (href) => pages.has(href) };
  return { menu, context, client: ds?.client.name, fleets: ds?.viewFleets ?? [] };
});

async function find(params: Params) {
  const { module, page = [] } = await params;
  const a = await access();
  const href = overviewHref(module, page.join("/") || undefined);
  const place = placeOf(a.menu, href);
  if (page.length > 1 || place?.tab.href !== href) notFound();
  return { ...a, module: place.module, page: page.length ? place.page : null };
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { module, page } = await find(params);
  return { title: page ? `${page.label} dashboard` : `${module.label} overview` };
}

export default async function OverviewPage({ params }: { params: Params }) {
  const { module, page, context, client, fleets } = await find(params);
  const scope = [client, fleets.join(", ")].filter(Boolean).join(" · ");
  if (page)
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <PageHeader eyebrow={module.label} title={`${page.label} dashboard`} note={page.hint} />
        <Suspense fallback={<Waiting full />}>
          <PageDash id={`${module.key}/${page.key}`} context={context} scope={scope} />
        </Suspense>
      </div>
    );
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title={module.label} note="The main numbers of each part. Open a part for its full dashboard." />
      <div className="grid gap-4 lg:grid-cols-2">
        {module.pages
          .filter((p) => p.key)
          .map((p) => (
            <PartCard key={p.key} module={module.key} page={p} context={context} scope={scope} />
          ))}
      </div>
    </div>
  );
}

function PartCard({ module, page, context, scope }: { module: string; page: MenuPage; context: OverviewContext; scope: string }) {
  return (
    <section aria-label={page.label} className="tower-panel bg-card flex flex-col gap-4 rounded-xl border p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{page.label}</h2>
          <p className="text-muted-foreground text-xs">{page.hint}</p>
        </div>
        <Link href={overviewHref(module, page.key)} aria-label={`Open the ${page.label} dashboard`} className="text-primary flex shrink-0 items-center gap-1 text-sm font-medium hover:underline">
          Open <ArrowRight className="size-4" />
        </Link>
      </div>
      <Suspense fallback={<Waiting />}>
        <PartNumbers id={`${module}/${page.key}`} context={context} scope={scope} />
      </Suspense>
    </section>
  );
}

/** Null when the numbers could not be read: that is said on the page and never shown as zero. */
async function read(id: string, context: OverviewContext): Promise<Dash | null> {
  try {
    return await dashOf(id, context);
  } catch (err) {
    logger.error({ err, dashboard: id }, "overview.failed");
    return null;
  }
}

const Failed = () => (
  <p role="status" className="text-muted-foreground text-sm">
    These numbers could not be read just now. Refresh the page to try again.
  </p>
);

const Scope = ({ dash, scope }: { dash: Dash; scope: string }) => (
  <p className="text-muted-foreground text-xs">{typeof dash.whole === "string" ? dash.whole : (!dash.whole && scope) || "All clients"}</p>
);

async function PartNumbers({ id, context, scope }: { id: string; context: OverviewContext; scope: string }) {
  const dash = await read(id, context);
  if (!dash) return <Failed />;
  const chart = dash.charts[0];
  return (
    <>
      <Scope dash={dash} scope={scope} />
      {dash.note && <p className="text-muted-foreground text-sm">{dash.note}</p>}
      <CounterGrid items={dash.counters.slice(0, 4)} small />
      {chart && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium">{chart.title}</h3>
          <ChartView chart={chart.kind === "bars" ? { ...chart, rows: chart.rows.slice(0, 5) } : chart} />
        </div>
      )}
    </>
  );
}

async function PageDash({ id, context, scope }: { id: string; context: OverviewContext; scope: string }) {
  const dash = await read(id, context);
  if (!dash)
    return (
      <Card>
        <CardContent>
          <Failed />
        </CardContent>
      </Card>
    );
  return (
    <>
      <Scope dash={dash} scope={scope} />
      {dash.note && <p role="status" className="rounded-lg border px-3 py-2 text-sm">{dash.note}</p>}
      <CounterGrid items={dash.counters} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {dash.charts.map((c) => (
          <ChartPanel key={c.title} chart={c} />
        ))}
        {dash.list && <ListPanel list={dash.list} />}
      </div>
    </>
  );
}

function Waiting({ full }: { full?: boolean }) {
  return (
    <div aria-label="Reading the numbers" className="space-y-4">
      <div className={`grid grid-cols-2 gap-3 ${full ? "lg:grid-cols-4" : ""}`}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-40 rounded-xl" />
    </div>
  );
}
