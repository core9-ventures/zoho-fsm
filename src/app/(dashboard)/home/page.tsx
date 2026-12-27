import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ChevronRight } from "lucide-react";
import { Panel } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import type { MenuModule } from "@/lib/modules";
import { HOME_ROLES, homeFor } from "@/lib/roles";
import { formatIn } from "@/lib/tz";
import { cn } from "@/lib/utils";
import { homeOf, todoOf, viewerOf, workPages } from "@/modules/overview";
import { OfficeHome, OfficeHomeWaiting } from "./office-home";

export const metadata: Metadata = { title: "Home" };

const TZ = "Asia/Karachi";

/**
 * Home. The office sees how the picked client is doing and what to do, sorted by who does it. A client's own people see
 * what waits for them, module by module. Every number opens its list, and nothing outside the person's menu is shown.
 */
export default async function HomePage() {
  const user = await requireUser();
  if (!HOME_ROLES.includes(user.role)) redirect(homeFor(user.role));
  const { shell, ds, menu, context } = await viewerOf(user);
  // A technician's menu, also when an admin looks through it, has no Home: it opens on the work.
  if (menu.length && !menu.some((m) => m.key === "home")) redirect(menu[0].pages[0].tabs[0].href);
  const customer = !!shell?.customer;
  const modules = menu.filter((m) => workPages(m).length > 0);
  const scope = [ds?.client.name, ds?.viewFleets.join(", ")].filter(Boolean).join(" · ");
  const key = `${ds?.client.id}|${ds?.viewFleets.join()}`;
  // Started together; each card waits for its own module only.
  const waiting = customer ? modules.map((m) => ({ module: m, todo: todoOf(m, context, true) })) : [];
  const now = new Date();
  const hour = Number(formatIn(now, TZ, "H"));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {ds && !customer
              ? `${ds.client.name} today`
              : `${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, ${user.fullName.split(" ")[0]}`}
          </h1>
          <p className="text-muted-foreground text-sm">
            {formatIn(now, TZ, "EEEE, d MMMM")}
            {customer ? scope && ` · ${scope}` : !!ds?.viewFleets.length && ` · ${ds.viewFleets.join(", ")}`}
          </p>
        </div>
        {customer && (
          <Button asChild>
            <Link href="/ds/ask">Ask for a visit</Link>
          </Button>
        )}
      </div>
      {modules.length === 0 && <p className="text-muted-foreground text-sm">Your account has no module with work yet.</p>}
      {!customer && modules.length > 0 && (
        <Suspense key={key} fallback={<OfficeHomeWaiting />}>
          <OfficeHome view={homeOf(modules, context)} />
        </Suspense>
      )}
      {/* Each module is read on its own, so a slow one never holds back the rest. */}
      <div className="gap-4 lg:columns-2">
        {waiting.map(({ module: m, todo }) => (
          <Suspense key={`${m.key}|${key}`} fallback={<Waiting title={m.label} />}>
            <ModuleTodo title={m.label} todo={todo} />
          </Suspense>
        ))}
      </div>
      <Suspense>
        <Clear waiting={waiting} />
      </Suspense>
    </div>
  );
}

const Waiting = ({ title }: { title: string }) => (
  <Panel title={title} className="mb-4 break-inside-avoid">
    <Skeleton className="h-24 rounded-lg" />
  </Panel>
);

type Waits = { module: MenuModule; todo: ReturnType<typeof todoOf> };

/** The modules without work, in one line, so nobody wonders whether they were read. */
async function Clear({ waiting }: { waiting: Waits[] }) {
  const read = await Promise.all(waiting.map(async (w) => ({ label: w.module.label, ...(await w.todo) })));
  const clear = read.filter((r) => !r.items.length && !r.failed.length).map((r) => r.label);
  return clear.length > 0 && <p className="text-muted-foreground text-sm">Nothing waits in {clear.join(", ")}.</p>;
}

async function ModuleTodo({ title, todo }: { title: string; todo: Waits["todo"] }) {
  const { items, failed } = await todo;
  if (!items.length && !failed.length) return null;
  const covers = new Set(items.map((t) => t.covers));
  return (
    <Panel title={title} extra={covers.size === 1 ? [...covers][0] : undefined} className="mb-4 break-inside-avoid">
      <ul className="divide-y">
        {items.map((t) => (
          <li key={t.label}>
            <Link href={t.href} className="hover:bg-accent/50 -mx-2 flex items-center gap-3 rounded-md px-2 py-2.5">
              <span
                className={cn(
                  "ds-num min-w-20 shrink-0 text-right text-lg font-semibold tabular-nums",
                  t.tone === "r" && "text-red-600 dark:text-red-400",
                  t.tone === "a" && "text-amber-600 dark:text-amber-400",
                )}
              >
                {t.value.toLocaleString()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t.label}</span>
                <span className="text-muted-foreground block text-xs">{t.action}{t.hint && ` · ${t.hint}`}</span>
              </span>
              <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
      {failed.length > 0 && (
        <p role="status" className="text-muted-foreground mt-2 text-sm">
          Could not be read just now: {failed.join(", ")}.
        </p>
      )}
    </Panel>
  );
}
