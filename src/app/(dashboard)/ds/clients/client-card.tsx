"use client";

import { ChevronRight } from "lucide-react";
import { Mark } from "@/components/ds/layout/client-picker";
import { explained } from "@/lib/explain";
import { OPEN_CLIENT } from "@/lib/ds/client-tabs";
import { cn } from "@/lib/utils";
import type { ClientCardView } from "@/modules/overview";

/** One client: how many vehicles are online and its most urgent work. A click opens it as a tab (client-tabs.tsx does that). */
export function ClientCard({ card: { client, online, jobs }, i }: { card: ClientCardView; i: number }) {
  return (
    <button
      type="button"
      {...explained("Opens this client in a tab of its own, with its vehicles, visits and numbers.", undefined, client.name)}
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_CLIENT, { detail: client.id }))}
      className="bg-card hover:border-primary/50 focus-visible:ring-ring flex flex-col rounded-xl border p-5 text-left transition-colors outline-none focus-visible:ring-2"
    >
      <span className="flex w-full items-center gap-2.5">
        <Mark client={client} i={i} className="size-7" />
        <span className="min-w-0 flex-1 truncate font-semibold">{client.name}</span>
        <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
      </span>
      {online && (
        <span className="mt-4 block w-full">
          <span className="ds-num text-2xl font-semibold tabular-nums">{online.value}</span>
          {online.share !== undefined && (
            <>
              <span className="text-muted-foreground ml-2 text-sm">online</span>
              <span className="bg-muted mt-2 block h-1.5 overflow-hidden rounded" aria-hidden>
                <span className="bg-primary block h-full rounded" style={{ width: `${online.share}%` }} />
              </span>
            </>
          )}
          <span className="text-muted-foreground mt-1.5 block text-xs">{online.note}</span>
        </span>
      )}
      {jobs.length > 0 && (
        <span className="mt-3 block w-full space-y-1 border-t pt-3">
          {jobs.map((j) => (
            <span key={j.action} className="flex items-baseline gap-2.5 text-sm">
              <span className={cn("ds-num min-w-8 text-right font-semibold tabular-nums", j.urgent && "text-red-600 dark:text-red-400")}>{j.value.toLocaleString()}</span>
              {j.action}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}
