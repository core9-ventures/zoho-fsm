import Link from "next/link";
import { Building2, ChevronRight, Phone, Wrench } from "lucide-react";
import { ChartView } from "@/components/overview/dash-parts";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { Fact, HomeView, Job, TowerCard, Who } from "@/modules/overview";

const GROUPS: { who: Who; title: string; icon: typeof Wrench }[] = [
  { who: "visit", title: "Send a technician", icon: Wrench },
  { who: "call", title: "Call the transporter", icon: Phone },
  { who: "office", title: "Do from the office", icon: Building2 },
];
const CARD = "bg-card rounded-xl border";
/** Vehicles named under a job; the list behind it has them all. */
const NAMED = 3;

/** "9 tasks need your review, 4 of them urgent." */
const summary = (jobs: Job[]) => {
  const urgent = jobs.filter((j) => j.urgent).length;
  return `${jobs.length === 1 ? "1 task needs" : `${jobs.length} tasks need`} your review${urgent ? `, ${urgent} urgent` : ""}.`;
};

/** Home for the office: how the client is doing, then the work, sorted by who does it. */
export async function OfficeHome({ view }: { view: Promise<HomeView> }) {
  const { facts, tower, jobs, shared, failed, missing } = await view;
  const groups = GROUPS.filter((g) => jobs[g.who].length > 0);
  return (
    <div className="arrive space-y-6">
      {facts.length > 0 && (
        <section aria-label="How the client is doing" className={cn(CARD, "grid gap-x-8 gap-y-5 p-5 sm:grid-cols-2 xl:grid-cols-4")}>
          {facts.map((f) => (
            <FactCell key={f.label} fact={f} />
          ))}
        </section>
      )}
      {!!tower?.length && (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Control tower</h2>
            <p className="text-muted-foreground text-sm">Vehicle health, safety and trends</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-[repeat(var(--cards),minmax(0,1fr))]" style={{ "--cards": tower.length } as React.CSSProperties}>
            {tower.map((t) => (
              <TowerPanel key={t.href} card={t} />
            ))}
          </div>
        </section>
      )}
      {groups.length > 0 ? (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Tasks to review</h2>
            <p className="text-muted-foreground text-sm">{summary(Object.values(jobs).flat())}</p>
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-[repeat(var(--groups),minmax(0,1fr))]" style={{ "--groups": groups.length } as React.CSSProperties}>
            {groups.map(({ who, title, icon: Icon }) => (
              <div key={who} className={cn(CARD, "p-4")}>
                <h3 className="flex items-center gap-2.5 text-sm font-semibold">
                  <span className="bg-primary/10 text-primary flex size-8 items-center justify-center rounded-lg">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  {title}
                </h3>
                <ul className="mt-2 divide-y">
                  {jobs[who].map((j) => (
                    <JobRow key={j.href + j.action} job={j} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ) : (
        !failed.length && !missing && <p className="text-muted-foreground text-sm">Nothing to review right now. Everything is in order.</p>
      )}
      {shared.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            Shared by all clients <span className="text-muted-foreground ml-1 font-normal">Jobs, invoices and spare devices</span>
          </h2>
          <ul className={cn(CARD, "grid gap-x-8 px-4 sm:grid-cols-2 lg:grid-cols-3")}>
            {shared.map((j) => (
              <JobRow key={j.href + j.action} job={j} />
            ))}
          </ul>
        </section>
      )}
      {missing && (
        <p role="status" className="text-muted-foreground text-sm">
          {missing}
        </p>
      )}
      {failed.length > 0 && (
        <p role="status" className="text-muted-foreground text-sm">
          Could not be read just now: {failed.join(", ")}.
        </p>
      )}
    </div>
  );
}

const TOWER_TONE: Record<string, string> = { r: "text-red-600 dark:text-red-400", a: "text-amber-600 dark:text-amber-400" };

function TowerPanel({ card: { title, href, numbers, chart, note } }: { card: TowerCard }) {
  return (
    <div className={cn(CARD, "space-y-4 p-4")}>
      <h3 className="text-sm font-semibold">
        <Link href={href} className="hover:text-primary flex items-center justify-between gap-2">
          {title}
          <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
        </Link>
      </h3>
      {numbers.length > 0 && (
        <div className="grid grid-cols-2 gap-4">
          {numbers.map((k) => (
            <Link key={k.label} href={k.href ?? href} className="hover:bg-accent/50 -m-2 block rounded-lg p-2 transition-colors">
              <span className="text-muted-foreground block text-xs">{k.label}</span>
              <span className={cn("ds-num mt-0.5 block text-2xl font-semibold tabular-nums", k.value !== 0 && TOWER_TONE[k.tone ?? ""])}>{k.value.toLocaleString()}</span>
              <span className="text-muted-foreground block text-xs">{k.hint}</span>
            </Link>
          ))}
        </div>
      )}
      {chart && (
        <div>
          <p className="text-muted-foreground mb-2 text-xs">{chart.title}</p>
          <ChartView chart={chart} />
        </div>
      )}
      {note && <p className="text-muted-foreground text-sm">{note}</p>}
    </div>
  );
}

function FactCell({ fact: f }: { fact: Fact }) {
  const body = (
    <>
      <span className="text-muted-foreground block text-xs">{f.label}</span>
      <span className="ds-num mt-0.5 block text-2xl font-semibold tabular-nums">{f.value}</span>
      {f.share !== undefined && (
        <span className="bg-muted mt-2 block h-1.5 overflow-hidden rounded" aria-hidden>
          <span className="bg-primary block h-full rounded" style={{ width: `${f.share}%` }} />
        </span>
      )}
      <span className="text-muted-foreground mt-1.5 block text-xs">{f.note}</span>
    </>
  );
  return f.href ? (
    <Link href={f.href} className="hover:bg-accent/50 -m-2 block rounded-lg p-2 transition-colors">
      {body}
    </Link>
  ) : (
    <div data-tile>{body}</div>
  );
}

export function JobRow({ job: j }: { job: Job }) {
  const more = (j.vehicles?.length ?? 0) - NAMED;
  return (
    <li>
      <Link href={j.href} className="hover:bg-accent/50 -mx-2 flex items-start gap-3 rounded-lg px-2 py-3 transition-colors">
        <span className={cn("ds-num min-w-10 shrink-0 text-right text-xl leading-6 font-semibold tabular-nums", j.urgent && "text-red-600 dark:text-red-400")}>
          {j.value.toLocaleString()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-6 font-medium">
            {j.action}
            {j.urgent && <span className="ml-2 text-xs font-semibold text-red-600 dark:text-red-400">Urgent</span>}
          </span>
          <span className="text-muted-foreground block text-xs">{j.why}</span>
          {!!j.vehicles?.length && (
            <span className="mt-1 block text-xs">
              {j.vehicles.slice(0, NAMED).join(", ")}
              {more > 0 && <span className="text-muted-foreground"> and {more} more</span>}
            </span>
          )}
        </span>
        <ChevronRight aria-hidden className="text-muted-foreground mt-1 size-4 shrink-0" />
      </Link>
    </li>
  );
}

export const OfficeHomeWaiting = () => (
  <div aria-label="Reading" className="space-y-6">
    <Skeleton className="h-28 rounded-xl" />
    <div className="grid gap-4 lg:grid-cols-3">
      {GROUPS.map((g) => (
        <Skeleton key={g.who} className="h-72 rounded-xl" />
      ))}
    </div>
  </div>
);
