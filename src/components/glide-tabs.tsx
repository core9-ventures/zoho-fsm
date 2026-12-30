"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const OPEN = "[aria-current=page],[aria-selected=true]";

/** A row of tabs whose line slides to the tab you press. The tabs are plain links or buttons inside. */
export function GlideTabs({ className, children, ...props }: React.ComponentProps<"div">) {
  const row = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = row.current;
    const bar = line.current;
    if (!el || !bar) return;
    const to = (tab: HTMLElement | null) => {
      bar.style.opacity = tab ? "1" : "0";
      if (tab) bar.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop + tab.offsetHeight - el.clientHeight}px) scaleX(${tab.offsetWidth})`;
    };
    const sync = () => to(el.querySelector<HTMLElement>(OPEN));
    // It moves on the press itself; the page may still be loading.
    const press = (e: MouseEvent) => {
      const tab = e.target instanceof Element ? e.target.closest<HTMLElement>("a,button") : null;
      if (tab && tab.parentElement === el && !e.ctrlKey && !e.metaKey && !e.shiftKey) to(tab);
    };
    // The first time it is simply there.
    bar.style.transition = "none";
    sync();
    bar.getBoundingClientRect();
    bar.style.transition = "";
    el.dataset.glide = "on";
    const changes = new MutationObserver(sync);
    changes.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current", "aria-selected"] });
    const size = new ResizeObserver(sync);
    size.observe(el);
    el.addEventListener("click", press);
    return () => {
      changes.disconnect();
      size.disconnect();
      el.removeEventListener("click", press);
    };
  }, []);

  return (
    <div ref={row} className={cn("relative", className)} {...props}>
      {children}
      <span ref={line} aria-hidden className="glide-line opacity-0" />
    </div>
  );
}
