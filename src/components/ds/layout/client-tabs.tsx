"use client";

import { Building2, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Mark, shortName, type ClientOption } from "./client-picker";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { afterClose, readTabs, type ClientTabsState } from "@/lib/ds/client-tabs";
import { cn } from "@/lib/ds/utils";
import { switchClientAction } from "@/modules/ds/auth/auth.actions";

/** From this many closed clients on, the list gets a search box. */
const SEARCH_FROM = 8;

/**
 * The open clients as tabs, like a browser (computer and tablet): × closes one, + opens another, Alt+1…9 switches.
 * Each tab goes back to the page it was left on. The browser remembers the tabs of each person.
 */
export function ClientTabs({
  clients,
  customerId,
  userId,
  home,
  addHref,
}: {
  clients: ClientOption[];
  customerId: string;
  userId: string;
  home: string;
  /** Where a new client is added, for people who may. */
  addHref?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [tabs, setTabs] = useState<ClientTabsState>({ open: [customerId], at: {} });
  const [find, setFind] = useState("");
  const key = `core9.clients.${userId}`;
  const ids = clients.map((c) => c.id).join();

  // Also when the client was changed elsewhere, such as from a link: the client on screen always has a tab.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(key);
    } catch {
      /* storage unavailable: only the client on screen */
    }
    setTabs(readTabs(saved, ids.split(","), customerId));
  }, [key, ids, customerId]);

  const save = (next: ClientTabsState) => {
    setTabs(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const go = (id: string, next: ClientTabsState) =>
    start(async () => {
      if (!(await switchClientAction(id)).ok) {
        toast.error("Could not open this client.");
        return;
      }
      save(next);
      router.push(next.at[id] ?? home);
      router.refresh();
    });

  const show = (id: string) => {
    if (id === customerId || pending) return;
    const open = tabs.open.includes(id) ? tabs.open : [...tabs.open, id];
    go(id, { open, at: { ...tabs.at, [customerId]: location.pathname + location.search } });
  };

  const close = (id: string) => {
    if (tabs.open.length < 2 || pending) return;
    const { next, show: neighbour } = afterClose(tabs, id);
    if (id === customerId) go(neighbour, next);
    else save(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || !/^[1-9]$/.test(e.key)) return;
      const id = tabs.open[Number(e.key) - 1];
      if (!id) return;
      e.preventDefault();
      show(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const closed = clients.filter((c) => !tabs.open.includes(c.id));
  const listed = closed.filter((c) => `${c.name} ${shortName(c)}`.toLowerCase().includes(find.trim().toLowerCase()));
  const colour = (c: ClientOption) => clients.indexOf(c);
  const button = "focus-visible:ring-ring rounded-md outline-none focus-visible:ring-2";

  return (
    <nav aria-label="Open clients" aria-busy={pending} className="bg-muted hidden shrink-0 items-end gap-1 overflow-x-auto px-3 pt-1.5 md:flex">
      {tabs.open.map((id, i) => {
        const c = clients.find((x) => x.id === id);
        if (!c) return null;
        const on = id === customerId;
        return (
          <div
            key={id}
            onAuxClick={(e) => e.button === 1 && close(id)}
            className={cn(
              "flex h-9 max-w-56 min-w-28 items-center gap-1 rounded-t-lg pr-1.5 pl-1 text-sm transition-colors",
              on ? "bg-background text-foreground font-medium" : "text-muted-foreground hover:bg-background/60",
            )}
          >
            <button
              type="button"
              aria-current={on ? "true" : undefined}
              title={i < 9 ? `${c.name} (Alt+${i + 1})` : c.name}
              onClick={() => show(id)}
              className={cn(button, "flex h-7 min-w-0 flex-1 items-center gap-2 px-1.5 text-left")}
            >
              <Mark client={c} i={colour(c)} className="size-5" />
              <span className="truncate">{shortName(c)}</span>
            </button>
            {tabs.open.length > 1 && (
              <button type="button" aria-label={`Close ${c.name}`} title="Close" onClick={() => close(id)} className={cn(button, "hover:bg-accent p-1")}>
                <X className="size-3.5" />
              </button>
            )}
          </div>
        );
      })}
      {(closed.length > 0 || addHref) && (
        <DropdownMenu onOpenChange={() => setFind("")}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(button, "text-muted-foreground hover:bg-background/60 hover:text-foreground mb-1 flex h-7 shrink-0 items-center gap-1.5 px-2 text-sm")}
            >
              <Plus className="size-4" />
              Open client
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
              {closed.length ? "Open a client" : "Every client is open"}
            </DropdownMenuLabel>
            {closed.length >= SEARCH_FROM && (
              <div className="p-1">
                {/* The menu would take the letters for itself. */}
                <Input value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()} placeholder="Find a client" aria-label="Find a client" />
              </div>
            )}
            <div className="max-h-80 overflow-y-auto">
              {listed.map((c) => (
                <DropdownMenuItem key={c.id} onSelect={() => show(c.id)}>
                  <Mark client={c} i={colour(c)} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                </DropdownMenuItem>
              ))}
              {closed.length > 0 && !listed.length && <p className="text-muted-foreground px-2 py-1.5 text-sm">No client with this name.</p>}
            </div>
            {addHref && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href={addHref}>
                    <Building2 className="size-4" />
                    Add a new client
                  </Link>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </nav>
  );
}
