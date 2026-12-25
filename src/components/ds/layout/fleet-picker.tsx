"use client";

import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/ds/utils";
import { pickFleetAction } from "@/modules/ds/auth/auth.actions";

/** The fleet box in the top bar: tick one or more fleets to look at; none ticked = all fleets. */
export function FleetPicker({ fleets, picked }: { fleets: string[]; picked: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Ticks show at once; the page follows when the server has saved them.
  const [ticked, setTicked] = useState(picked);
  const [seen, setSeen] = useState(picked);
  if (picked.join("|") !== seen.join("|")) {
    setSeen(picked);
    setTicked(picked);
  }

  const save = (next: string[]) => {
    const all = !next.length || fleets.every((f) => next.includes(f));
    setTicked(all ? [] : next);
    start(async () => {
      if ((await pickFleetAction(all ? [] : next)).ok) router.refresh();
      else toast.error("Could not change the fleets.");
    });
  };
  const toggle = (f: string) => save(ticked.includes(f) ? ticked.filter((x) => x !== f) : [...ticked, f]);
  const label = !ticked.length
    ? "All fleets"
    : ticked.length <= 2
      ? ticked.join(" + ")
      : `${ticked[0]} + ${ticked.length - 1} more`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          aria-label="Fleet"
          className={cn(
            "h-8 max-w-52 min-w-0 shrink gap-1.5 px-2 text-sm font-medium",
            ticked.length > 0 && "border-primary text-primary",
            pending && "opacity-70",
          )}
        >
          <span className="truncate">{label}</span>
          <ChevronDown className="text-muted-foreground size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Fleets to show</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={!ticked.length}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={() => save([])}
        >
          All fleets
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {fleets.map((f) => (
          <DropdownMenuCheckboxItem
            key={f}
            checked={ticked.includes(f)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => toggle(f)}
          >
            {f}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
