import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Kpi, Panel, urlWith } from "@/components/ds/domain/widgets";
import type { CurrentUser } from "@/lib/ds/auth";
import { formatIn } from "@/lib/ds/tz";
import { oldData } from "@/modules/ds/old-data/old-data.service";

const PATH = "/ds/admin";
const MOST = 200;

/** Admin › Old data: what came over from the old service portal for this client, and what is still missing in it. */
export async function OldData({ user, gap }: { user: CurrentUser; gap: string }) {
  const data = await oldData(user);
  if (!data.moved.some((m) => m.value))
    return (
      <p className="text-muted-foreground rounded-lg border p-6 text-sm">
        Nothing has been moved in from the old portal for {user.client.name} yet.
      </p>
    );
  const open = data.gaps.find((g) => g.key === gap && g.rows);
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Everything of {user.client.name} that came from the old service portal.
        {data.lastImport && ` Last moved in on ${formatIn(data.lastImport, user.client.timeZone)}.`}
      </p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {data.moved.map((m) => (
          <Kpi key={m.label} label={m.label} value={m.value.toLocaleString("en")} href={m.href} />
        ))}
      </div>
      <Panel title="What is still missing" extra="Click a line to see it">
        <ul className="divide-y">
          {data.gaps.map((g) => {
            const line = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{g.label}</span>
                  <span className="text-muted-foreground block text-xs">{g.hint}</span>
                </span>
                <span
                  className={`ds-num text-lg font-semibold tabular-nums ${g.count ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}
                >
                  {g.count.toLocaleString("en")}
                </span>
              </>
            );
            return (
              <li key={g.key}>
                {g.count ? (
                  <Link
                    href={g.href ?? urlWith(PATH, { tab: "old", gap: g.key })}
                    className="hover:bg-accent/50 -mx-2 flex items-center gap-3 rounded px-2 py-2.5"
                    aria-current={open?.key === g.key ? "true" : undefined}
                  >
                    {line}
                    <ChevronRight className="text-muted-foreground size-4" />
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 py-2.5 pr-7">{line}</div>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>
      {open?.rows && (
        <Panel title={open.label} extra={open.count > MOST ? `First ${MOST} of ${open.count}` : open.count}>
          <ul className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
            {open.rows.slice(0, MOST).map((r) => (
              <li key={r.id} className="border-b py-2 text-sm">
                <Link href={r.href} className="font-mono font-medium hover:underline">
                  {r.title}
                </Link>
                <span className="text-muted-foreground block text-xs">{r.note}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
