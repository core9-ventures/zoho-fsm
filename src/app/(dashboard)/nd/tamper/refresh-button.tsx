"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Reads the trips and alerts from DriveSense again: every `everySeconds` while the page is open and visible, and on
 * the Refresh button. Shows when the page was last read.
 */
export function AutoRefresh({ everySeconds, checkedAt }: { everySeconds: number; checkedAt: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") start(() => router.refresh());
    }, everySeconds * 1000);
    return () => window.clearInterval(timer);
  }, [everySeconds, router]);

  const time = new Date(checkedAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground text-xs" aria-live="polite">
        {pending ? "Checking…" : `Checked ${time} · every ${Math.round(everySeconds / 60)} min`}
      </span>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => start(() => router.refresh())}>
        {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Refresh
      </Button>
    </div>
  );
}
