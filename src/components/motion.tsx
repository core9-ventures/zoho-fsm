"use client";

import { useEffect, useRef } from "react";
import { useSonner } from "sonner";

const PRESSABLE = "button,a,summary,[role=button],[role=menuitem]";
/** A success this long after a press no longer belongs to it. */
const BELONGS_MS = 20_000;
/** How far the page gives at its end, and how long it waits before it springs back. */
const GIVE = 26;
const REST_MS = 90;

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Movements of the whole app that need a little script (the rest is in app/motion.css):
 * a dialog opens from the button that was pressed, that button pulses when its work is done, and a page gives a little
 * when you scroll past its end.
 */
export function Motion() {
  const pressed = useRef<{ el: HTMLElement; at: number } | null>(null);
  const seen = useRef(new Set<string>());
  const { toasts } = useSonner();

  useEffect(() => {
    // "click" also covers Enter and Space.
    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(PRESSABLE) : null;
      const box = el?.getBoundingClientRect();
      if (!el || !box?.width) return;
      pressed.current = { el, at: Date.now() };
      const root = document.documentElement.style;
      root.setProperty("--from-x", `${Math.round(box.left + box.width / 2)}px`);
      root.setProperty("--from-y", `${Math.round(box.top + box.height / 2)}px`);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    for (const t of toasts) {
      const key = `${t.id}:${t.type}`;
      if (t.type !== "success" || seen.current.has(key)) continue;
      seen.current.add(key);
      const last = pressed.current;
      if (!last?.el.isConnected || Date.now() - last.at > BELONGS_MS || calm()) continue;
      const color = "rgb(16 185 129 / 0.6)";
      last.el.animate([{ boxShadow: `0 0 0 0 ${color}` }, { boxShadow: "0 0 0 12px rgb(16 185 129 / 0)" }], { duration: 650, easing: "ease-out" });
    }
  }, [toasts]);

  useEffect(() => {
    let pulled = 0;
    let moved: HTMLElement | null = null;
    let timer = 0;
    const back = () => {
      if (moved) {
        moved.style.transition = "translate 0.45s cubic-bezier(0.2, 1.3, 0.4, 1)";
        moved.style.translate = "";
      }
      moved = null;
      pulled = 0;
    };
    const onWheel = (e: WheelEvent) => {
      // A map or a zoom uses the wheel for itself.
      if (e.defaultPrevented || e.ctrlKey || e.shiftKey || !e.deltaY || calm()) return;
      const main = e.target instanceof Element ? e.target.closest<HTMLElement>("main") : null;
      if (!main || main.scrollHeight <= main.clientHeight + 1) return;
      for (let el = e.target as Element | null; el; el = el === main ? null : el.parentElement) {
        const room = e.deltaY > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop;
        if (room > 1 && (el === main || /auto|scroll/.test(getComputedStyle(el).overflowY))) return;
      }
      if (Math.sign(pulled) !== Math.sign(e.deltaY)) pulled = 0;
      pulled += e.deltaY;
      moved = main;
      main.style.transition = "translate 0.08s linear";
      main.style.translate = `0 ${(-Math.sign(pulled) * GIVE * (1 - Math.exp(-Math.abs(pulled) / 320))).toFixed(1)}px`;
      window.clearTimeout(timer);
      timer = window.setTimeout(back, REST_MS);
    };
    document.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      document.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
      back();
    };
  }, []);

  return null;
}
