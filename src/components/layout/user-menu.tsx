"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { CircleHelp, HardHat, KeyRound, LogOut, Palette, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useView } from "@/components/ds/layout/view-switch";
import type { View } from "@/lib/ds/roles";
import { DESIGNS, type Design } from "@/lib/ds/design";
import { setMyDesignAction } from "@/lib/ds/design.actions";
import { ROLE_LABEL, type AppRole } from "@/lib/roles";
import type { AppPermission } from "@/lib/permissions";

export type MenuUser = {
  name: string;
  email: string;
  role: AppRole;
  customRoleId: string | null;
  customRoleName: string | null;
  permissions: AppPermission[];
  companyName: string | null;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "?";

/** Account menu: Help (DriveSense), Design (Classic / Modern, light or dark with the theme button), password, sign out. */
export function UserMenu({ user, design, help = false, view = null }: { user: MenuUser; design: Design; help?: boolean; view?: View | null }) {
  const router = useRouter();
  const [, start] = useTransition();
  const office = useView();
  const pick = (d: string) =>
    start(async () => {
      const res = await setMyDesignAction(d);
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-9 gap-2 px-2" aria-label="Account menu">
          <Avatar className="size-7">
            <AvatarFallback className="text-xs">{initials(user.name)}</AvatarFallback>
          </Avatar>
          <span className="hidden text-sm font-medium xl:inline">{user.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="space-y-0.5">
          <p className="truncate font-medium">{user.name}</p>
          <p className="text-muted-foreground truncate text-xs font-normal">{user.email}</p>
          <p className="text-muted-foreground text-xs font-normal">
            {user.customRoleName ?? ROLE_LABEL[user.role]}
            {user.companyName ? ` · ${user.companyName}` : ""}
          </p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {help && (
          <DropdownMenuItem asChild>
            <Link href="/ds/help">
              <CircleHelp /> Help
            </Link>
          </DropdownMenuItem>
        )}
        {view && (
          <DropdownMenuItem disabled={office.pending} onSelect={() => office.pick(view === "tech" ? "admin" : "tech")}>
            {view === "tech" ? <Undo2 /> : <HardHat />} {view === "tech" ? "Back to the office view" : "See the technician view"}
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette className="text-muted-foreground mr-2 size-4" /> Design
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={design} onValueChange={pick}>
              {DESIGNS.map(([k, l, hint]) => (
                <DropdownMenuRadioItem key={k} value={k}>
                  {l}
                  <span className="text-muted-foreground ml-auto pl-3 text-xs">
                    {hint}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => pick("default")}>Use the default for everyone</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem asChild>
          <Link href="/account">
            <KeyRound /> Change password
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          {/* A plain anchor on purpose: next/link would prefetch this URL and sign the user out as the menu opens. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/api/session/end">
            <LogOut /> Sign out
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
