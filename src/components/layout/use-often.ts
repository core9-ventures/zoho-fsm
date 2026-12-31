"use client";

import { useEffect, useMemo, useState } from "react";
import type { MenuModule } from "@/lib/modules";
import { mostUsed, readVisits, visited, type Visits } from "@/lib/often";

export type OftenScreen = { href: string; label: string; module: string };

/** Counts the screens this person opens, in this browser only, and gives the ones they open most from today's menu. */
export function useOften(menu: MenuModule[], pathname: string, person: string): OftenScreen[] {
  const [visits, setVisits] = useState<Visits>({});
  const screens = useMemo(
    () => new Map(menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => [t.href, { href: t.href, label: t.label, module: m.label }] as const)))),
    [menu],
  );
  const isScreen = screens.has(pathname);

  useEffect(() => {
    const key = `fieldserve.often.${person}`;
    try {
      const had = readVisits(localStorage.getItem(key));
      const now = isScreen ? visited(had, pathname, Date.now()) : had;
      if (isScreen) localStorage.setItem(key, JSON.stringify(now));
      setVisits(now);
    } catch {
      /* storage unavailable: no list */
    }
  }, [person, pathname, isScreen]);

  return useMemo(
    () => mostUsed(visits, [...screens.keys()].filter((h) => h !== pathname), Date.now()).map((h) => screens.get(h)!),
    [visits, screens, pathname],
  );
}
