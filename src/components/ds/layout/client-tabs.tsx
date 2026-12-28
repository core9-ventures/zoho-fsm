"use client";

import { Building2, LayoutGrid, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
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
import { afterClose, CLIENTS_PAGE, OPEN_CLIENT, readTabs, reopen, type ClientTabsState } from "@/lib/ds/client-tabs";
import { cn } from "@/lib/ds/utils";
import { switchClientAction } from "@/modules/ds/auth/auth.actions";

/** From this many closed clients on, the list gets a search box. */
const SEARCH_FROM = 8;

/**
 * The open clients as tabs, like a browser (computer and tablet): × closes one (and can be undone), + opens another, Alt+1…9 switches.
 * With none open, the Clients page shows them all.
 * Each tab goes back to the page it was left on. The browser remembers the tabs of each person.
 */
export function ClientTabs({
  clients,
  customerId,
  userId,
  home,
  onClients,
  addHref,
}: {
  clients: ClientOption[];
  customerId: string;
  userId: string;
  home: string;
  /** The Clients page is on screen: no client is. */
  onClients: boolean;
  /** Where a new client is added, for people who may. */
  addHref?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [tabs, setTabs] = useState<ClientTabsState>({ open: onClients ? [] : [customerId], at: {} });
  const latest = useRef(tabs);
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
    keep(key, readTabs(saved, ids.split(","), onClients ? null : customerId));
  }, [key, ids, customerId, onClients]);

  const keep = (at: string, next: ClientTabsState) => {
    latest.current = next;
    setTabs(next);
    try {
      localStorage.setItem(at, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const save = (next: ClientTabsState) => keep(key, next);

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
    if ((id === customerId && !onClients) || pending) return;
    const open = tabs.open.includes(id) ? tabs.open : [...tabs.open, id];
    go(id, { open, at: onClients ? tabs.at : { ...tabs.at, [customerId]: location.pathname + location.search } });
  };

  const close = (id: string) => {
    if (pending) return;
    const { next, show: neighbour } = afterClose(tabs, id);
    const onScreen = id === customerId && !onClients;
    const place = tabs.open.indexOf(id);
    const page = onScreen ? location.pathname + location.search : tabs.at[id];
    if (!onScreen) save(next);
    else if (neighbour) go(neighbour, next);
    else {
      save(next);
      router.push(CLIENTS_PAGE);
    }
    // At the bottom, so it does not cover the top bar; one message at a time.
    toast(`Closed ${clients.find((c) => c.id === id)?.name ?? "the client"}`, {
      id: "client-closed",
      position: "bottom-right",
      duration: 5_000,
      closeButton: true,
      action: {
        label: "Undo",
        onClick: () => {
          const back = reopen(latest.current, id, place, page);
          if (onScreen) go(id, back);
          else save(back);
        },
      },
    });
  };

  // A card on the Clients page asks for its client.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      if (typeof id === "string" && clients.some((c) => c.id === id)) show(id);
    };
    window.addEventListener(OPEN_CLIENT, onOpen);
    return () => window.removeEventListener(OPEN_CLIENT, onOpen);
  });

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
      <Link
        href={CLIENTS_PAGE}
        onClick={() => !onClients && save({ ...tabs, at: { ...tabs.at, [customerId]: location.pathname + location.search } })}
        aria-current={onClients ? "page" : undefined}
        className={cn(
          "focus-visible:ring-ring flex h-9 shrink-0 items-center gap-2 rounded-t-lg px-3 text-sm transition-colors outline-none focus-visible:ring-2",
          onClients ? "bg-background text-foreground font-medium" : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
        )}
      >
        <LayoutGrid className="size-4" />
        Clients
      </Link>
      {tabs.open.map((id, i) => {
        const c = clients.find((x) => x.id === id);
        if (!c) return null;
        const on = id === customerId && !onClients;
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
            <button type="button" aria-label={`Close ${c.name}`} title="Close" onClick={() => close(id)} className={cn(button, "hover:bg-accent p-1")}>
              <X className="size-3.5" />
            </button>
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
