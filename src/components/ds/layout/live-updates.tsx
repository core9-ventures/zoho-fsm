"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Keeps the open page current: on a "change" event from /api/v1/stream the server re-renders the page
 * (debounced, like the old portal's 120 ms re-fetch). Shows a small dot with the connection state.
 */
export function LiveUpdates() {
  const router = useRouter();
  const [on, setOn] = useState(false);
  useEffect(() => {
    const es = new EventSource("/api/v1/ds/stream");
    let t: ReturnType<typeof setTimeout> | null = null;
    es.onopen = () => setOn(true);
    es.onerror = () => setOn(false);
    es.addEventListener("change", () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => router.refresh(), 300);
    });
    return () => {
      if (t) clearTimeout(t);
      es.close();
    };
  }, [router]);
  return (
    <span
      className="text-muted-foreground hidden items-center gap-1.5 text-xs sm:flex"
      title={on ? "Live updates on" : "Live updates reconnecting"}
    >
      <span className={`size-2 rounded-full ${on ? "bg-emerald-500" : "bg-amber-500"}`} />
      {on ? "Live" : "Reconnecting"}
    </span>
  );
}
