"use client";

import { Bell } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { myNotificationsAction, readNotificationsAction } from "@/modules/notifications/notifications.actions";

type Item = { id: string; title: string; body: string | null; link: string | null; isRead: boolean; createdAt: Date };
const EVERY_MS = 60_000;

/** The person's notifications, read again every minute while the page is visible. */
export function NotificationBell() {
  const router = useRouter();
  const [state, setState] = useState<{ unread: number; items: Item[] }>({ unread: 0, items: [] });

  const load = useCallback(async () => {
    const res = await myNotificationsAction().catch(() => null);
    if (res?.ok) setState(res.data);
  }, []);

  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(), EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  const open = async (n: Item) => {
    if (!n.isRead) await readNotificationsAction(n.id).catch(() => null);
    if (n.link) router.push(n.link);
    void load();
  };
  const readAll = async () => {
    await readNotificationsAction().catch(() => null);
    void load();
  };

  return (
    <DropdownMenu onOpenChange={(on) => on && void load()}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${state.unread} unread`}>
          <Bell className="size-4" />
          {state.unread > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] leading-4 text-white tabular-nums">
              {state.unread > 99 ? "99+" : state.unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 w-80 overflow-y-auto">
        <div className="flex items-center justify-between px-2 py-1.5">
          <p className="text-sm font-semibold">Notifications</p>
          {state.unread > 0 && (
            <button type="button" onClick={readAll} className="text-muted-foreground hover:text-foreground text-xs">
              Mark all read
            </button>
          )}
        </div>
        {state.items.length === 0 && <p className="text-muted-foreground px-2 py-6 text-center text-sm">Nothing new.</p>}
        {state.items.map((n) => (
          <DropdownMenuItem key={n.id} onSelect={() => void open(n)} className="flex-col items-start gap-0.5">
            <span className={cn("text-sm", !n.isRead && "font-semibold")}>{n.title}</span>
            {n.body && <span className="text-muted-foreground text-xs">{n.body}</span>}
            <span className="text-muted-foreground text-xs">
              {new Date(n.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
