"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A filter you can type in, synced to one URL search param (resets to page 1): typing narrows the list, which opens
 * under the field with a limited height and scrolls. For long lists such as cities; short ones use UrlSelect.
 */
export function UrlCombobox({
  param,
  label,
  options,
  allLabel = "All",
  className,
}: {
  param: string;
  label: string;
  options: { value: string; label: string }[];
  allLabel?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get(param) ?? "";
  const currentLabel = options.find((o) => o.value === current)?.label ?? current;

  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  // "Any …" first, then the options that contain what was typed.
  const shown = useMemo(() => {
    const t = text.trim().toLowerCase();
    const matches = t ? options.filter((o) => o.label.toLowerCase().includes(t)) : options;
    return [{ value: "", label: allLabel }, ...matches];
  }, [options, text, allLabel]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Keep the highlighted row in view while moving with the arrow keys.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(param, value);
    else next.delete(param);
    next.delete("page");
    router.replace(`${pathname}?${next.toString()}`);
    setOpen(false);
    setText("");
    input.current?.blur();
  };

  const openList = () => {
    setOpen(true);
    setActive(Math.max(0, shown.findIndex((o) => o.value === current)));
  };

  return (
    <div ref={box} className={cn("relative w-full sm:w-44", className)}>
      <div
        className={cn(
          "border-input dark:bg-input/30 flex h-9 items-center rounded-md border bg-transparent pr-1 shadow-xs transition-[color,box-shadow]",
          open && "border-ring ring-ring/50 ring-[3px]",
        )}
      >
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          value={open ? text : current ? currentLabel : ""}
          placeholder={open ? `Type a ${label.toLowerCase()}…` : allLabel}
          onFocus={openList}
          onClick={() => !open && openList()}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!open) return openList();
              setActive((a) => Math.min(shown.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && open) {
              e.preventDefault();
              const pick = shown[active];
              if (pick) choose(pick.value);
            } else if (e.key === "Escape") {
              setOpen(false);
              setText("");
            }
          }}
          className="placeholder:text-foreground h-full min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:opacity-100 focus:placeholder:opacity-50"
        />
        {current && !open ? (
          <button
            type="button"
            aria-label={`Clear the ${label.toLowerCase()} filter`}
            onClick={() => choose("")}
            className="text-muted-foreground hover:text-foreground rounded p-1"
          >
            <X className="size-4" />
          </button>
        ) : (
          <ChevronDown className="text-muted-foreground pointer-events-none mx-1 size-4 opacity-50" aria-hidden />
        )}
      </div>

      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          className="bg-popover text-popover-foreground absolute z-50 mt-1 max-h-64 w-full min-w-48 overflow-y-auto rounded-md border p-1 shadow-md"
        >
          {shown.length === 1 && text.trim() && (
            <li className="text-muted-foreground px-2 py-1.5 text-sm">No {label.toLowerCase()} matches “{text.trim()}”.</li>
          )}
          {shown.map((o, i) => (
            <li
              key={o.value || "__all__"}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === current}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o.value)}
              className={cn(
                "flex cursor-default items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm select-none",
                i === active && "bg-accent text-accent-foreground",
              )}
            >
              <span className="truncate">{o.label}</span>
              {o.value === current && <Check className="size-4 shrink-0" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
