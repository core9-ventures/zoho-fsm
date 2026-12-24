"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { VIEWS, type View } from "@/lib/ds/roles";
import { cn } from "@/lib/ds/utils";
import { setMyViewAction } from "@/lib/ds/view.actions";

/** Tech | Admin, for admins only: changes the menu and opens that view's home page. In the top bar, or the phone menu. */
export function ViewSwitch({ view, className, onPicked }: { view: View; className?: string; onPicked?: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const pick = (v: View) =>
    start(async () => {
      const res = await setMyViewAction(v);
      if (!res.ok) toast.error(res.error);
      else {
        onPicked?.();
        router.push(v === "tech" ? "/ds/field" : "/ds/dashboard");
      }
    });
  return (
    <div role="group" aria-label="View" className={cn("bg-muted flex shrink-0 rounded-md p-0.5", className)}>
      {VIEWS.map(([k, label]) => (
        <button
          key={k}
          type="button"
          aria-pressed={k === view}
          disabled={pending || k === view}
          onClick={() => pick(k)}
          className={cn(
            "flex-1 rounded px-2.5 py-1 text-xs font-medium transition-colors",
            k === view ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            pending && "opacity-60",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
