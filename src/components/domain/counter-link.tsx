"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { isOpenList } from "@/lib/open-list";
import { cn } from "@/lib/utils";

/** A counter that opens its list. While that list is the one on screen, the counter is circled. */
export function CounterLink({ href, className, ...rest }: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string }) {
  const open = isOpenList(href, usePathname(), useSearchParams().toString());
  return (
    <Link
      {...rest}
      href={href}
      aria-current={open ? "true" : undefined}
      className={cn(className, open && "ring-primary bg-primary/10 text-foreground ring-2")}
    />
  );
}
