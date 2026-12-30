"use client";

import { useRef } from "react";

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The button inside leans a few pixels towards the mouse. For the one main button of a page. */
export function Magnetic({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const set = (x: number, y: number) => {
    if (box.current) box.current.style.transform = x || y ? `translate(${x}px, ${y}px)` : "";
  };
  return (
    <div
      ref={box}
      className="transition-transform duration-200 ease-out"
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || calm()) return;
        const r = e.currentTarget.getBoundingClientRect();
        set(((e.clientX - r.left) / r.width - 0.5) * 8, ((e.clientY - r.top) / r.height - 0.5) * 6);
      }}
      onPointerLeave={() => set(0, 0)}
    >
      {children}
    </div>
  );
}

/** A picture tilts a little with the speed of the mouse and settles again. */
export function Tilt({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const rest = useRef(0);
  const settle = () => {
    if (box.current) box.current.style.transform = "";
  };
  return (
    <div
      ref={box}
      className="transition-transform duration-300 ease-out"
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || calm() || !box.current) return;
        const turn = Math.max(-4, Math.min(4, e.movementX / 4));
        box.current.style.transform = `perspective(700px) rotateY(${turn}deg)`;
        window.clearTimeout(rest.current);
        rest.current = window.setTimeout(settle, 90);
      }}
      onPointerLeave={settle}
    >
      {children}
    </div>
  );
}
