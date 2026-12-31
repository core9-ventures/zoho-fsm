"use client";

import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type Action = { key: string; label: string; icon?: React.ReactNode; danger?: boolean; run: () => void };
/** Up to this many stand next to the main button; more than that go into one menu, so the next step is easy to find. */
const BESIDE = 2;

/** The other things that can be done here, next to the one main button. */
export function MoreActions({ actions, disabled }: { actions: Action[]; disabled?: boolean }) {
  if (actions.length <= BESIDE)
    return actions.map((a) => (
      <Button key={a.key} size="sm" variant="outline" disabled={disabled} onClick={a.run} className={a.danger ? "text-destructive" : undefined}>
        {a.icon} {a.label}
      </Button>
    ));
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" disabled={disabled}>
          <Ellipsis /> More
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {actions.map((a) => (
          <DropdownMenuItem key={a.key} variant={a.danger ? "destructive" : "default"} onSelect={a.run}>
            {a.icon} {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
