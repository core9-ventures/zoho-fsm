"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

/** A line under the top edge from the click on a link until its screen is there, so a click is always answered. */
export function LoadingBar() {
  return (
    <Suspense>
      <Bar />
    </Suspense>
  );
}

function Bar() {
  const here = `${usePathname()}?${useSearchParams()}`;
  // The address the click was made on: once the address changes, the new screen is there.
  const [from, setFrom] = useState<string | null>(null);
  const loading = from === here;

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a");
      if (!link?.href || link.target === "_blank" || link.hasAttribute("download")) return;
      const to = new URL(link.href);
      if (to.origin !== location.origin || to.pathname.startsWith("/api/")) return;
      if (to.pathname === location.pathname && to.search === location.search) return;
      link.dataset.going = "";
      setFrom(here);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [here]);

  useEffect(() => {
    if (!loading) return;
    const root = document.documentElement;
    const stop = setTimeout(() => setFrom(null), 60_000);
    // A quick page never fades; a slow one shows within 0.4 seconds that it is on its way.
    const slow = setTimeout(() => (root.dataset.waiting = ""), 300);
    return () => {
      clearTimeout(stop);
      clearTimeout(slow);
      delete root.dataset.waiting;
      document.querySelectorAll<HTMLElement>("a[data-going]").forEach((a) => delete a.dataset.going);
    };
  }, [loading]);

  if (!loading) return null;
  return (
    <div role="progressbar" aria-label="Loading" className="bg-primary/20 fixed inset-x-0 top-0 z-50 h-1 overflow-hidden">
      <div className="bg-primary h-full w-1/3 animate-[loading-bar_1s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:animate-none" />
    </div>
  );
}
