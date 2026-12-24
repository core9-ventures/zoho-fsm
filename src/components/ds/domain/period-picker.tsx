"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { NativeSelect } from "@/components/forms/field";
import { PERIOD_OPTIONS, periodCookie, type PeriodKey } from "@/modules/ds/fleet/period";

/**
 * The period picker every module shares (issue 18). The choice goes into the page address (so Back, bookmarks and exports
 * keep it) and into a cookie, so the other modules open on the same period.
 */
export function PeriodPicker({ period, from, to }: { period: PeriodKey; from: string; to: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);

  const go = (p: PeriodKey, fr = "", tt = "") => {
    const next = new URLSearchParams(params.toString());
    next.set("period", p);
    if (p === "custom") {
      if (fr) next.set("from", fr);
      else next.delete("from");
      if (tt) next.set("to", tt);
      else next.delete("to");
    } else {
      next.delete("from");
      next.delete("to");
    }
    next.delete("page");
    document.cookie = `ds_period=${periodCookie(p, fr, tt)}; path=/; max-age=31536000; samesite=lax`;
    router.replace(`${pathname}?${next.toString()}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-1 text-sm">
      <NativeSelect
        aria-label="Period"
        value={period}
        className="w-40"
        onChange={(e) => go(e.target.value as PeriodKey, f, t)}
      >
        {PERIOD_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
      {period === "custom" && (
        <>
          <input
            type="date"
            value={f}
            onChange={(e) => setF(e.target.value)}
            className="bg-background h-9 rounded-md border px-2"
            aria-label="From"
          />
          <input
            type="date"
            value={t}
            onChange={(e) => setT(e.target.value)}
            className="bg-background h-9 rounded-md border px-2"
            aria-label="To"
          />
          <button className="h-9 rounded-md border px-3" onClick={() => go("custom", f, t)}>
            Apply
          </button>
        </>
      )}
    </div>
  );
}
