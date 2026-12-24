"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EMBED_KEY, LOCKED_PAGES, type Embed } from "@/lib/ds/nav";
import { saveDefaultDesignAction, saveLayoutAction } from "@/modules/ds/admin/admin.actions";
import { DESIGNS, type Design } from "@/lib/ds/design";
import { cn } from "@/lib/ds/utils";

type Page = { key: string; label: string };

const newKey = () => {
  let k = "";
  do k = `x${Math.random().toString(36).slice(2, 8)}`;
  while (!EMBED_KEY.test(k));
  return k;
};

/**
 * Admin › Layout (legacy admin.js:257-283): drag or move menu items, rename them, hide the ones nobody uses, and add
 * embedded pages (another dashboard shown inside the portal). Saved for everyone on this client.
 */
export function LayoutEditor({
  pages,
  order: order0,
  names: names0,
  hidden: hidden0,
  embeds: embeds0,
}: {
  pages: Page[];
  order: string[];
  names: Record<string, string>;
  hidden: string[];
  embeds: Embed[];
}) {
  const router = useRouter();
  const [order, setOrder] = useState(order0);
  const [names, setNames] = useState(names0);
  const [hidden, setHidden] = useState(new Set(hidden0));
  const [embeds, setEmbeds] = useState(embeds0);
  const [embName, setEmbName] = useState("");
  const [embUrl, setEmbUrl] = useState("");
  const [pending, start] = useTransition();
  const drag = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const def = (k: string) => pages.find((p) => p.key === k)?.label ?? embeds.find((e) => e.key === k)?.name ?? k;
  const move = (k: string, d: number) =>
    setOrder((o) => {
      const i = o.indexOf(k);
      const j = i + d;
      if (i < 0 || j < 0 || j >= o.length) return o;
      const n = [...o];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  const dropOn = (target: string) => {
    const from = drag.current;
    drag.current = null;
    setOver(null);
    if (!from || from === target) return;
    setOrder((o) => {
      const n = o.filter((k) => k !== from);
      n.splice(n.indexOf(target), 0, from);
      return n;
    });
  };

  const addEmbed = () => {
    if (!embName.trim()) return toast.error("Enter a menu name");
    if (!/^https:\/\//i.test(embUrl.trim())) return toast.error("Enter a link that starts with https://");
    const key = newKey();
    setEmbeds((e) => [...e, { key, name: embName.trim(), url: embUrl.trim() }]);
    setOrder((o) => [...o, key]);
    setEmbName("");
    setEmbUrl("");
    toast.success("Added. Click Save layout to apply it.");
  };
  const removeEmbed = (k: string) => {
    setEmbeds((e) => e.filter((x) => x.key !== k));
    setOrder((o) => o.filter((x) => x !== k));
  };
  const reset = () => {
    setOrder([...pages.map((p) => p.key), ...embeds.map((e) => e.key)]);
    setNames({});
    setHidden(new Set());
  };
  const save = () =>
    start(async () => {
      const res = await saveLayoutAction({ order, names, hidden: [...hidden], embeds });
      if (!res.ok) toast.error(res.error);
      else {
        toast.success("Layout saved");
        router.refresh();
      }
    });

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Drag items to reorder the menu, rename them, hide the ones you don&apos;t use, or add an embedded page. Click{" "}
        <b>Save layout</b> to apply it for everyone.
      </p>
      <ul className="divide-y rounded-lg border">
        {order.map((k, i) => {
          const emb = embeds.find((e) => e.key === k);
          const off = hidden.has(k);
          return (
            <li
              key={k}
              draggable
              onDragStart={() => (drag.current = k)}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(k);
              }}
              onDragLeave={() => setOver((o) => (o === k ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                dropOn(k);
              }}
              onDragEnd={() => {
                drag.current = null;
                setOver(null);
              }}
              className={cn(
                "flex flex-wrap items-center gap-2 px-3 py-2",
                off && "opacity-50",
                over === k && "bg-accent",
              )}
            >
              <GripVertical className="text-muted-foreground size-4 cursor-grab" aria-hidden />
              <span className="text-muted-foreground w-5 text-xs">{i + 1}</span>
              <Input
                className="h-8 w-48"
                aria-label={`Menu name for ${def(k)}`}
                value={emb ? emb.name : (names[k] ?? "")}
                placeholder={def(k)}
                onChange={(e) => {
                  const v = e.target.value;
                  if (emb) setEmbeds((es) => es.map((x) => (x.key === k ? { ...x, name: v } : x)));
                  else setNames((n) => ({ ...n, [k]: v }));
                }}
              />
              {emb ? (
                <Input
                  className="h-8 min-w-48 flex-1"
                  aria-label="Link"
                  value={emb.url}
                  placeholder="https://…"
                  onChange={(e) => setEmbeds((es) => es.map((x) => (x.key === k ? { ...x, url: e.target.value } : x)))}
                />
              ) : (
                <span className="bg-muted rounded px-2 py-0.5 text-xs">{def(k)}</span>
              )}
              <div className="ml-auto flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label="Move up"
                  disabled={!i}
                  onClick={() => move(k, -1)}
                >
                  <ArrowUp className="size-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label="Move down"
                  disabled={i === order.length - 1}
                  onClick={() => move(k, 1)}
                >
                  <ArrowDown className="size-4" />
                </Button>
                {LOCKED_PAGES.includes(k) ? (
                  <span className="text-muted-foreground w-20 text-center text-xs">Always on</span>
                ) : (
                  <label className="flex w-20 items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={!off}
                      onChange={(e) =>
                        setHidden((h) => {
                          const n = new Set(h);
                          if (e.target.checked) n.delete(k);
                          else n.add(k);
                          return n;
                        })
                      }
                    />
                    Show
                  </label>
                )}
                {emb && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label="Remove"
                    onClick={() => removeEmbed(k)}
                  >
                    <X className="size-4" />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="space-y-2 rounded-lg border p-3">
        <p className="text-sm font-medium">Add an embedded page</p>
        <p className="text-muted-foreground text-xs">
          Adds a menu item that shows another dashboard or page, for example a fleet alarms dashboard. The other site
          must allow being shown inside another page; if it does not, the page offers a link instead.
        </p>
        <div className="flex flex-wrap gap-2">
          <Input
            className="w-60"
            placeholder="Menu name, e.g. Alarms trend"
            value={embName}
            onChange={(e) => setEmbName(e.target.value)}
          />
          <Input
            className="min-w-60 flex-1"
            placeholder="Link, e.g. https://…"
            value={embUrl}
            onChange={(e) => setEmbUrl(e.target.value)}
          />
          <Button variant="outline" onClick={addEmbed}>
            <Plus /> Add
          </Button>
        </div>
      </div>

      <div className="flex">
        <Button variant="ghost" onClick={reset}>
          Reset to default
        </Button>
        <Button className="ml-auto" disabled={pending} onClick={save}>
          Save layout
        </Button>
      </div>
    </div>
  );
}

/** Admin › Brand (legacy adminBrand): the logo shown at the top of the menu. */
export function BrandLogo({ hasLogo, version }: { hasLogo: boolean; version: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const send = (method: "POST" | "DELETE", file?: File) =>
    start(async () => {
      const body = file ? new FormData() : undefined;
      if (file) body!.set("file", file);
      const r = await fetch("/api/v1/ds/brand/logo", { method, body });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) toast.error(j.message ?? "The logo could not be saved.");
      else {
        toast.success(method === "POST" ? "Logo saved" : "Logo reset");
        router.refresh();
      }
    });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-16 min-w-28 items-center justify-center rounded-lg border bg-black px-4">
          {hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/v1/ds/brand/logo?v=${version}`} alt="Logo" className="max-h-10 max-w-48" />
          ) : (
            <span className="text-sm font-bold text-white">c9 DriveSense</span>
          )}
        </div>
        <input
          ref={input}
          type="file"
          hidden
          accept="image/png,image/webp,image/jpeg"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) send("POST", f);
          }}
        />
        <Button variant="outline" disabled={pending} onClick={() => input.current?.click()}>
          Upload logo
        </Button>
        {hasLogo && (
          <Button variant="ghost" disabled={pending} onClick={() => send("DELETE")}>
            Reset
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        PNG or WEBP on a transparent background works best on both the light and dark theme. At most 2 MB.
      </p>
    </div>
  );
}

/** Admin › Brand: the design everyone on this client sees unless they pick their own (menu under their name). */
export function DefaultDesign({ value }: { value: Design }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {DESIGNS.map(([k, l]) => (
          <Button
            key={k}
            variant={value === k ? "default" : "outline"}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await saveDefaultDesignAction(k);
                if (!res.ok) toast.error(res.error);
                else {
                  toast.success(`${l} is now the default design`);
                  router.refresh();
                }
              })
            }
          >
            {l} {k === "classic" ? "(old portal look)" : "(FieldServe look)"}
          </Button>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        People who chose a design themselves (menu under their name › Design) keep theirs. Light and dark work in both.
      </p>
    </div>
  );
}
