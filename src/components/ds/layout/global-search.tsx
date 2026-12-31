"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Hit = { href: string; title: string; sub: string; kind: "Vehicle" | "Device" | "Screen" };

/**
 * The one search box (header): type a plate or a device serial number; Enter or a click opens that vehicle or device,
 * wherever you are in the portal. Before you type it offers the screens you open most.
 */
export function GlobalSearch({ often = [] }: { often?: { href: string; label: string; module: string }[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const n = q.trim();
    if (n.replace(/[^a-z0-9]/gi, "").length < 2) {
      setHits(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/ds/search?q=${encodeURIComponent(n)}`, { signal: ctl.signal });
        const json = (await res.json()) as {
          data?: { vehicles: { id: string; plate: string; sub: string }[]; devices: { serial: string; sub: string }[] };
        };
        const d = json.data;
        setHits([
          ...(d?.vehicles ?? []).map((v) => ({
            href: `/ds/fleet/${encodeURIComponent(v.id)}`,
            title: v.plate,
            sub: v.sub,
            kind: "Vehicle" as const,
          })),
          ...(d?.devices ?? []).map((x) => ({
            href: `/ds/devices/${encodeURIComponent(x.serial)}`,
            title: x.serial,
            sub: x.sub,
            kind: "Device" as const,
          })),
        ]);
        setActive(0);
      } catch {
        /* a newer keystroke replaced this request */
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const typed = !!q.trim();
  const list: Hit[] | null = typed ? hits : often.length ? often.map((o) => ({ href: o.href, title: o.label, sub: o.module, kind: "Screen" })) : null;

  const go = (h: Hit) => {
    setOpen(false);
    setQ("");
    setHits(null);
    router.push(h.href);
  };

  return (
    <div ref={box} className="relative w-full min-w-0">
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(e.target.value.trim() ? 0 : -1);
          setOpen(true);
        }}
        onFocus={() => {
          // Enter in the empty box does nothing; an arrow key picks a screen.
          setActive(typed ? 0 : -1);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          else if (e.key === "ArrowDown" && list?.length) {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, list.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && list?.[active]) go(list[active]);
        }}
        placeholder="Find a plate or device serial"
        aria-label="Find a vehicle or device"
        autoComplete="off"
        inputMode="search"
        className="bg-background text-foreground placeholder:text-muted-foreground h-8 w-full rounded-md border pr-2 pl-8 text-sm"
      />
      {open && list && (
        <ul className="bg-popover absolute top-9 right-0 left-0 z-50 max-h-80 overflow-auto rounded-md border shadow-md">
          {!typed && <li className="text-muted-foreground px-3 pt-2 pb-1 text-xs">You open these often</li>}
          {list.length ? (
            list.map((h, i) => (
              <li key={`${h.kind}-${h.href}`}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(h)}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${i === active ? "bg-accent" : ""}`}
                >
                  <span className={h.kind === "Screen" ? "font-medium" : "font-mono font-medium"}>{h.title}</span>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{h.sub}</span>
                  {typed && <span className="text-muted-foreground text-xs uppercase">{h.kind}</span>}
                </button>
              </li>
            ))
          ) : (
            <li className="text-muted-foreground px-3 py-2 text-sm">No vehicle or device matches.</li>
          )}
        </ul>
      )}
    </div>
  );
}
