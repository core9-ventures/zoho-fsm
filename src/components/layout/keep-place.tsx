"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeOf, type MenuModule } from "@/lib/modules";

/** How far each address was scrolled, and the last address (filters included) seen of each page. */
const places = new Map<string, number>();
const addresses = new Map<string, string>();
/** Set while the browser's Back or Forward is on its way to another address. */
let travelling = false;
/** The address a back link is on its way to. */
let returning: string | null = null;

/** The browser's own list of visited pages (Chrome, Edge, new Safari); older browsers have none. */
const browserNavigation = () =>
  (
    window as unknown as {
      navigation?: EventTarget & { currentEntry?: { index: number }; entries(): { url: string | null }[] };
    }
  ).navigation;

const addressOf = (pathname: string, search: string) => {
  const q = new URLSearchParams(search).toString();
  return q ? `${pathname}?${q}` : pathname;
};

/** What scrolls: the office frame's own main area, or the whole page in the technician's frame. */
function scroller(): Element | null {
  const main = document.querySelector("main");
  return main && /auto|scroll/.test(getComputedStyle(main).overflowY) ? main : document.scrollingElement;
}

/**
 * A filter, sort or tab on the same page leaves you where you are; Back returns to where you were; another page starts
 * at its top. Next.js jumps to the top for all three when the page scrolls inside the frame. Goes after the page.
 */
export function KeepPlace() {
  return (
    <Suspense>
      <Keep />
    </Suspense>
  );
}

function Keep() {
  const pathname = usePathname();
  const here = addressOf(pathname, useSearchParams().toString());
  const last = useRef<{ here: string; pathname: string; top: number } | null>(null);
  // A link in a menu opens a screen, so it starts at the top even when only the "?tab=" differs.
  const fromMenu = useRef(false);

  useEffect(() => {
    const onScroll = (e: Event) => {
      const el = scroller();
      if (!el || !last.current || travelling || (e.target !== el && e.target !== document)) return;
      // Between two pages the browser moves by itself; that is nobody's place.
      if (addressOf(location.pathname, location.search) !== last.current.here) return;
      last.current.top = el.scrollTop;
      places.set(last.current.here, el.scrollTop);
    };
    const onPop = () => {
      travelling = addressOf(location.pathname, location.search) !== last.current?.here;
    };
    // Next.js can draw the other page before "popstate" gets here, so where the browser has it, "navigate" tells first.
    const nav = browserNavigation();
    const onNavigate = (e: Event) => {
      const { navigationType, destination } = e as Event & { navigationType: string; destination: { url: string } };
      // Next.js also tidies the address while it draws the page; only Back and Forward count.
      if (navigationType !== "traverse") return;
      const to = new URL(destination.url);
      travelling = addressOf(to.pathname, to.search) !== last.current?.here;
    };
    const onClick = (e: MouseEvent) => {
      // The scroll signal can still be on its way when a click opens the next page.
      onScroll({ target: document } as unknown as Event);
      const link = (e.target as Element | null)?.closest?.("a");
      fromMenu.current = !!link && !document.querySelector("main")?.contains(link);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("click", onClick, true);
    if (nav) nav.addEventListener("navigate", onNavigate);
    else window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("click", onClick, true);
      nav?.removeEventListener("navigate", onNavigate);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  useLayoutEffect(() => {
    const before = last.current;
    const el = scroller();
    if (!el || before?.here === here) return;
    const back = travelling || returning === here;
    const samePage = before?.pathname === pathname && !fromMenu.current;
    travelling = false;
    returning = null;
    fromMenu.current = false;
    addresses.set(pathname, here);
    const to = back ? (places.get(here) ?? 0) : samePage ? before.top : before ? 0 : el.scrollTop;
    last.current = { here, pathname, top: to };
    if (location.hash && !back) return;
    el.scrollTop = to;
    if (!to) return;

    // The rows can arrive a moment later: try again until the page is long enough, or the person scrolls.
    const until = Date.now() + 1500;
    let frame = 0;
    const stop = () => cancelAnimationFrame(frame);
    const again = () => {
      if (el.scrollTop < to - 1) el.scrollTop = to;
      if (el.scrollTop < to - 1 && Date.now() < until) frame = requestAnimationFrame(again);
    };
    frame = requestAnimationFrame(again);
    const touched = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    touched.forEach((t) => window.addEventListener(t, stop, { once: true, passive: true }));
    return () => {
      stop();
      touched.forEach((t) => window.removeEventListener(t, stop));
    };
  }, [here, pathname]);

  return null;
}

type Place = { href: string; label: string };

/** The page before this one in this tab, where the browser tells. */
function pathBefore(): string | null {
  const nav = browserNavigation();
  const index = nav?.currentEntry?.index ?? 0;
  const url = index > 0 ? nav?.entries()[index - 1]?.url : null;
  return url ? new URL(url).pathname : null;
}

/**
 * "‹ Fleet": back to the list with its filters and place. When the person came from another of the `from` screens, it
 * names that one and goes there instead.
 */
export function BackLink({ href, label, from = [] }: Place & { from?: Place[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const [came, setCame] = useState<Place | null>(null);
  useEffect(() => {
    const path = pathBefore();
    setCame((path && [{ href, label }, ...from].find((p) => p.href === path)) || null);
    // The lists are rebuilt on every render; only another page can change the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, href]);

  return (
    <Link
      href={came?.href ?? href}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm hover:underline print:hidden"
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (came) return router.back();
        returning = addresses.get(href) ?? href;
        router.push(returning);
      }}
    >
      <ChevronLeft className="size-4" /> {came?.label ?? label}
    </Link>
  );
}

/** The back link of every page that is not itself in the menu, such as one vehicle, one job or a form. */
export function BackBar({ menu, pathname }: { menu: MenuModule[]; pathname: string }) {
  const place = placeOf(menu, pathname);
  const tabs = menu.flatMap((m) => m.pages.flatMap((p) => p.tabs));
  if (!place || tabs.some((t) => t.href.split("?")[0] === pathname || t.also?.includes(pathname))) return null;
  return (
    <div className="mb-3">
      <BackLink href={place.tab.href} label={place.tab.label} from={tabs.filter((t) => !t.href.includes("?"))} />
    </div>
  );
}
