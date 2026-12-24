"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

/** Finger/mouse signature on a canvas, stored as a PNG data URL (legacy forms.js signature pads). */
export function SignaturePad({
  value,
  onChange,
  disabled,
  label,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  disabled?: boolean;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    if (value) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, c.width, c.height);
      img.src = value;
    }
    // Only draw the stored value on first render / when cleared from outside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value === null]);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * e.currentTarget.width,
      y: ((e.clientY - r.top) / r.height) * e.currentTarget.height,
    };
  };

  return (
    <div className="space-y-1">
      <canvas
        ref={ref}
        width={480}
        height={160}
        aria-label={label}
        className="w-full max-w-md touch-none rounded-md border bg-white"
        onPointerDown={(e) => {
          if (disabled) return;
          drawing.current = true;
          const ctx = e.currentTarget.getContext("2d")!;
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d")!;
          const p = pos(e);
          ctx.lineWidth = 2.2;
          ctx.lineCap = "round";
          ctx.strokeStyle = "#111";
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          dirty.current = true;
        }}
        onPointerUp={(e) => {
          if (!drawing.current) return;
          drawing.current = false;
          if (dirty.current) onChange(e.currentTarget.toDataURL("image/png"));
        }}
      />
      {!disabled && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            dirty.current = false;
            onChange(null);
          }}
        >
          Clear
        </Button>
      )}
    </div>
  );
}
