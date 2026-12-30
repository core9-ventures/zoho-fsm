"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { meaningAt, placeNear, type Meaning } from "@/lib/explain-dom";

type Shown = Meaning & { box: DOMRect };

/** "1" when a person switched the small explanations off in the Guide. */
export const EXPLAIN_OFF = "core9.explain.off";
/** A status label answers at once. A button waits a little, so it is not in the way of people who know it. */
const LABEL_MS = 100;
const BUTTON_MS = 600;
/** Inside these a tap already does something, so it must not open the explanation instead. */
const TAP_TARGET = "a,button,[role=button],[role=link],tr.cursor-pointer";
/** Boxes to type in or pick from: a tap on their name may explain it, because the box itself can still be tapped. */
const TEXT_BOX = "textarea,select,input:not([type=checkbox],[type=radio],[type=file])";

const isOff = () => {
  try {
    return localStorage.getItem(EXPLAIN_OFF) === "1";
  } catch {
    return false;
  }
};

/**
 * One small pop-up for the whole app. It explains status labels (`data-explain`, lib/explain.ts) and buttons and fields
 * (by their words, lib/glossary.ts) on mouse over, keyboard focus or, on a phone, a tap. One listener serves everything,
 * so long tables stay fast and a new screen needs no wiring.
 */
export function ExplainLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: Element | null = null;
    let timer = 0;
    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      setShown(null);
    };
    const open = (target: EventTarget | null, wait?: number) => {
      const hit = target instanceof Element && !isOff() ? meaningAt(target, location.pathname) : null;
      if (hit?.el === current) return !!hit;
      hide();
      if (!hit) return false;
      current = hit.el;
      const show = () => hit.el.isConnected && setShown({ ...hit.meaning, box: hit.el.getBoundingClientRect() });
      if (wait === 0) show();
      else timer = window.setTimeout(show, wait ?? (hit.label ? LABEL_MS : BUTTON_MS));
      return true;
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "touch") open(e.target);
    };
    let touch = false;
    // Pressing a button is the answer to "what does it do": the text goes away and stays away until the pointer leaves.
    const pointer = (e: PointerEvent) => {
      touch = e.pointerType === "touch";
      window.clearTimeout(timer);
      if (touch) current = null;
      setShown(null);
    };
    const tap = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!touch || !el || el.closest(TAP_TARGET)) return;
      const label = el.closest("label");
      if (label && !el.closest("[data-explain]")) {
        if (!label.htmlFor || !label.control?.matches(TEXT_BOX)) return;
        if (open(el, 0)) e.preventDefault();
      } else if (!el.closest("input,select,textarea")) open(el, 0);
    };
    const focus = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.matches(":focus-visible") && !e.target.matches("input,select,textarea")) open(e.target);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("click", tap);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("click", tap);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  useLayoutEffect(() => {
    if (bubble.current && shown) placeNear(bubble.current, shown.box);
  }, [shown]);

  if (!shown) return null;
  return createPortal(
    <div
      ref={bubble}
      key={`${shown.title}-${shown.box.left}-${shown.box.top}`}
      role="tooltip"
      style={{ visibility: "hidden" }}
      className="explain-in bg-popover text-popover-foreground pointer-events-none fixed top-0 left-0 z-[100] w-max max-w-[min(20rem,calc(100vw-1rem))] rounded-lg border px-3 py-2 text-sm leading-snug shadow-lg"
    >
      <p className="font-medium">{shown.title}</p>
      <p className="text-muted-foreground mt-0.5">{shown.text}</p>
      {[["What you can do", shown.todo] as const, ["What happens next", shown.next] as const].map(
        ([name, text]) =>
          text && (
            <p key={name} className="mt-1.5 border-t pt-1.5">
              <span className="text-primary block text-xs font-semibold">{name}</span>
              <span className="text-muted-foreground">{text}</span>
            </p>
          ),
      )}
    </div>,
    document.body,
  );
}
