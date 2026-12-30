"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const HOLD_MS = 800;

/**
 * A button for things that cannot be undone: it only works when it is held for a moment, so a slip of the hand deletes
 * nothing. With the keyboard or a screen reader a normal press is enough, because that never happens by accident.
 */
export function HoldButton({ onConfirm, children, ...props }: Omit<React.ComponentProps<typeof Button>, "onClick" | "asChild"> & { onConfirm: () => void }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef(0);
  const stop = () => {
    window.clearTimeout(timer.current);
    setHolding(false);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <Button
      {...props}
      type="button"
      data-holding={holding}
      className="relative touch-none overflow-hidden select-none"
      style={{ "--hold": `${HOLD_MS}ms` } as React.CSSProperties}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        setHolding(true);
        timer.current = window.setTimeout(() => {
          setHolding(false);
          onConfirm();
        }, HOLD_MS);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      // A click without a mouse or finger behind it: keyboard or screen reader.
      onClick={(e) => e.detail === 0 && onConfirm()}
    >
      <span aria-hidden className="hold-fill" />
      <span className="relative inline-flex items-center gap-2">{children}</span>
    </Button>
  );
}
