"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Two date boxes synced to `?from=` and `?to=` (both days included); resets to page 1. `label` says which date of
 * the record is filtered ("Created", "Issued", "Installed"), so the user knows what the range applies to.
 */
export function DateRangeFilter({ label = "Created" }: { label?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete("page");
    router.replace(`${pathname}?${next.toString()}`);
  };

  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={`${label} date range`}>
      <span className="text-muted-foreground shrink-0 text-xs">{label}</span>
      <Input
        type="date"
        aria-label={`${label} from`}
        value={from}
        max={to || undefined}
        onChange={(e) => set({ from: e.target.value })}
        className="w-full sm:w-36"
      />
      <span className="text-muted-foreground text-xs">to</span>
      <Input
        type="date"
        aria-label={`${label} to`}
        value={to}
        min={from || undefined}
        onChange={(e) => set({ to: e.target.value })}
        className="w-full sm:w-36"
      />
      {(from || to) && (
        <Button type="button" variant="ghost" size="icon" aria-label="Clear dates" onClick={() => set({ from: "", to: "" })}>
          <X />
        </Button>
      )}
    </div>
  );
}
