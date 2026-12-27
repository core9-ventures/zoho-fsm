"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import type { FleetTree } from "@/lib/ds/fleet-types";
import { cn } from "@/lib/ds/utils";
import { pickFleetAction } from "@/modules/ds/auth/auth.actions";

type FleetType = FleetTree[number]["types"][number];
const stay = (e: Event) => e.preventDefault();

/**
 * The fleet box in the top bar: tick fleet types, or open a type and tick single fleets; none ticked = all fleets.
 * On "All clients" the types stand under their client.
 */
export function FleetPicker({ tree, picked }: { tree: FleetTree; picked: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Ticks show at once; the page follows when the server has saved them.
  const [ticked, setTicked] = useState(picked);
  const [seen, setSeen] = useState(picked);
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<string[]>([]);
  if (picked.join("|") !== seen.join("|")) {
    setSeen(picked);
    setTicked(picked);
  }

  const save = (next: string[]) => {
    const all = tree.every((c) => c.types.every((t) => next.includes(t.value)));
    setTicked(all ? [] : next);
    start(async () => {
      const res = await pickFleetAction(all ? [] : next);
      if (res.ok) return router.refresh();
      setTicked(picked);
      toast.error(
        "tooMany" in res ? "Too many fleets ticked. Tick the fleet type instead." : "Could not change the fleets.",
      );
    });
  };
  const without = (t: FleetType) => ticked.filter((x) => x !== t.value && !t.fleets.some((f) => f.value === x));
  const toggleType = (t: FleetType) => save(ticked.includes(t.value) ? without(t) : [...without(t), t.value]);
  const toggleFleet = (t: FleetType, value: string) => {
    // Taking one fleet out of a ticked type leaves its other fleets ticked.
    const now = ticked.includes(t.value)
      ? t.fleets.map((f) => f.value)
      : ticked.filter((x) => t.fleets.some((f) => f.value === x));
    const next = now.includes(value) ? now.filter((x) => x !== value) : [...now, value];
    save([...without(t), ...(next.length === t.fleets.length ? [t.value] : next)]);
  };

  const q = find.trim().toLowerCase();
  const label = !ticked.length
    ? "All fleet types"
    : ticked.length <= 2
      ? ticked.join(" + ")
      : `${ticked[0]} + ${ticked.length - 1} more`;

  return (
    <DropdownMenu onOpenChange={() => setFind("")}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          aria-label="Fleet type"
          className={cn(
            "h-8 max-w-56 min-w-0 shrink gap-1.5 px-2 text-sm font-medium",
            ticked.length > 0 && "border-primary text-primary",
            pending && "opacity-70",
          )}
        >
          <span className="truncate">{label}</span>
          <ChevronDown className="text-muted-foreground size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Fleet types to show</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={!ticked.length} onSelect={stay} onCheckedChange={() => save([])}>
          All fleet types
        </DropdownMenuCheckboxItem>
        <Input
          aria-label="Find a fleet"
          placeholder="Find a fleet"
          className="my-1 h-8"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          // The menu would take the letters as a jump to an item.
          onKeyDown={(e) => !["Escape", "Tab", "ArrowDown"].includes(e.key) && e.stopPropagation()}
        />
        {tree.map((c) => (
          <div key={c.client}>
            {tree.length > 1 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{c.client}</DropdownMenuLabel>
              </>
            )}
            {c.types.map((t) => {
              const hits = q ? t.fleets.filter((f) => f.label.toLowerCase().includes(q)) : t.fleets;
              if (q && !hits.length && !t.label.toLowerCase().includes(q)) return null;
              const whole = ticked.includes(t.value);
              const some = t.fleets.filter((f) => ticked.includes(f.value)).length;
              const shown = open.includes(t.value) || (!!q && hits.length > 0);
              return (
                <div key={t.value}>
                  <div className="flex items-center">
                    <DropdownMenuCheckboxItem
                      className="min-w-0 flex-1"
                      checked={whole}
                      onSelect={stay}
                      onCheckedChange={() => toggleType(t)}
                    >
                      {t.label}
                      {some > 0 && !whole && (
                        <span className="text-primary text-xs">
                          {some} of {t.fleets.length}
                        </span>
                      )}
                    </DropdownMenuCheckboxItem>
                    {t.fleets.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={shown}
                        aria-label={`Fleets in ${t.label}`}
                        className="text-muted-foreground hover:bg-accent flex h-8 shrink-0 items-center gap-1 rounded-sm px-2 text-xs"
                        onClick={() =>
                          setOpen(open.includes(t.value) ? open.filter((x) => x !== t.value) : [...open, t.value])
                        }
                      >
                        {t.fleets.length}
                        <ChevronRight className={cn("size-3.5 transition-transform", shown && "rotate-90")} />
                      </button>
                    )}
                  </div>
                  {shown &&
                    hits.map((f) => (
                      <DropdownMenuCheckboxItem
                        key={f.value}
                        className="ml-5"
                        checked={whole || ticked.includes(f.value)}
                        onSelect={stay}
                        onCheckedChange={() => toggleFleet(t, f.value)}
                      >
                        {f.label}
                      </DropdownMenuCheckboxItem>
                    ))}
                </div>
              );
            })}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
