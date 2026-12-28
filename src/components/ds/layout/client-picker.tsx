"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { KNOWN_CLIENTS, keyOf } from "@/lib/ds/clients";
import { cn } from "@/lib/ds/utils";
import { switchClientAction } from "@/modules/ds/auth/auth.actions";

/** id = FSM Customer id, key = ds-job client id ("ul"), which KNOWN_CLIENTS is keyed by. */
export type ClientOption = {
  id: string;
  key: string;
  name: string;
  /** A tab that is not a client itself, such as ND: its mark, the client whose data it opens, and its first page. */
  tag?: string;
  clientId?: string;
  home?: string;
};

/** One colour per client, so the open client is told apart at a glance. */
const COLOURS = ["bg-sky-700", "bg-rose-700", "bg-amber-700", "bg-emerald-700", "bg-violet-700", "bg-teal-700"];

export const shortName = (c: ClientOption) => KNOWN_CLIENTS[keyOf(c)]?.shortName ?? c.name;
const letters = (c: ClientOption) =>
  (c.tag ?? KNOWN_CLIENTS[keyOf(c)]?.tag ?? c.name)
    .replace(/[^A-Za-zÀ-ÿ ]/g, "")
    .split(/\s+/)
    .map((w) => w.slice(0, w.length <= 3 ? 3 : 2))
    .join("")
    .slice(0, 3)
    .toUpperCase();

export function Mark({ client, i, className }: { client: ClientOption; i: number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white",
        COLOURS[i % COLOURS.length],
        className,
      )}
    >
      {letters(client)}
    </span>
  );
}

/**
 * The client workspace picker in the top bar: colour mark and short name, Alt+1…9 to switch without the menu.
 * `phone`: on a wider screen the client tabs do this, with the same keys.
 */
export function ClientPicker({ clients, customerId: clientId, home, phone }: { clients: ClientOption[]; customerId: string; home: string; phone?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const at = Math.max(
    0,
    clients.findIndex((c) => c.id === clientId),
  );
  const current = clients[at];

  const go = (c: ClientOption) => {
    if (c.id === clientId) return;
    start(async () => {
      if ((await switchClientAction(c.clientId ?? c.id)).ok) {
        // To or from a tab with pages of its own.
        if (c.home || current?.home) router.push(c.home ?? home);
        router.refresh();
        toast.success(`Switched to ${c.name}`);
      } else toast.error("Could not switch client.");
    });
  };

  useEffect(() => {
    if (phone) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const n = Number(e.key);
      const c = e.key.trim() && Number.isInteger(n) ? clients[n - 1] : undefined;
      if (c) {
        e.preventDefault();
        go(c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!current) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          aria-label="Client workspace"
          disabled={pending}
          className={cn("h-8 max-w-56 min-w-0 shrink gap-2 px-2 text-sm font-medium", phone && "md:hidden")}
        >
          <Mark client={current} i={at} className="size-5" />
          <span className="truncate">{shortName(current)}</span>
          <ChevronsUpDown className="text-muted-foreground size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Switch client</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {clients.map((c, i) => (
          <DropdownMenuItem key={c.id} onSelect={() => go(c)} className={cn(c.id === clientId && "bg-accent")}>
            <Mark client={c} i={i} />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {c.id === clientId ? (
              <Check className="size-4" />
            ) : (
              !phone && i < 9 && <DropdownMenuShortcut>Alt+{i + 1}</DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
