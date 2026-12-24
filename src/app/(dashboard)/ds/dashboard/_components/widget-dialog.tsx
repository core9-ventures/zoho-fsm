"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AGG, GRAINS, OPS, PERIODS, VIZ, type Filter, type Widget } from "@/modules/ds/boards/builder";
import { deleteDatasetAction, renameBoardAction, saveWidgetsAction } from "@/modules/ds/boards/boards.actions";

export type SourceSchema = Record<
  string,
  { label: string; dateField?: string; fields: { k: string; l: string; t: string }[] }
>;

const blankWidget = (): Widget => ({
  id: "",
  src: "fleet",
  viz: "bar",
  dim: "transporter",
  agg: "count",
  period: "all",
  top: 10,
  w: 6,
});

/**
 * Add a widget to a screen, or change one (legacy builder.js widget editor): data, chart, grouping, measure, any
 * number of filters (all must match), and a period (preset or custom dates).
 */
export function WidgetDialog({
  code,
  widgets,
  schema,
  initial,
}: {
  code: string;
  widgets: Widget[];
  schema: SourceSchema;
  /** The widget to change; absent = add a new one. */
  initial?: Widget;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [w, setW] = useState<Widget>(initial ?? blankWidget());
  const [filters, setFilters] = useState<Filter[]>(initial?.filters ?? []);
  const [pending, start] = useTransition();
  const src = schema[w.src];
  const grouped = w.viz !== "kpi" && w.viz !== "table";
  const dateDim = src?.fields.find((f) => f.k === w.dim)?.t === "date";
  const set = (p: Partial<Widget>) => setW((x) => ({ ...x, ...p }));
  const setFilter = (i: number, p: Partial<Filter>) =>
    setFilters((fs) => fs.map((f, k) => (k === i ? { ...f, ...p } : f)));
  const custom = w.period === "custom";
  const badDates = custom && (!w.from || !w.to || w.from > w.to);

  const save = () =>
    start(async () => {
      const next: Widget = {
        ...w,
        id: initial?.id ?? `w${Date.now().toString(36)}`,
        filters: filters.filter((f) => f.f),
        ...(custom ? {} : { from: undefined, to: undefined }),
      };
      const list = initial ? widgets.map((x) => (x.id === initial.id ? next : x)) : [...widgets, next];
      const res = await saveWidgetsAction(code, list as never);
      if (!res.ok) toast.error(res.error);
      else {
        setOpen(false);
        router.refresh();
      }
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setW(initial ?? blankWidget());
          setFilters(initial?.filters ?? []);
        }
      }}
    >
      <DialogTrigger asChild>
        {initial ? (
          <Button size="icon" variant="ghost" aria-label="Change widget">
            <Pencil className="size-4" />
          </Button>
        ) : (
          <Button>
            <Plus /> Add widget
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{initial ? "Change widget" : "Add widget"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Data">
            <NativeSelect
              value={w.src}
              onChange={(e) => {
                set({ src: e.target.value, dim: schema[e.target.value]?.fields[0]?.k, dim2: undefined, mf: undefined });
                setFilters([]);
              }}
            >
              {Object.entries(schema).map(([k, s]) => (
                <option key={k} value={k}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Show as">
            <NativeSelect value={w.viz} onChange={(e) => set({ viz: e.target.value })}>
              {VIZ.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {grouped && (
            <Field label="Group by">
              <NativeSelect value={w.dim ?? ""} onChange={(e) => set({ dim: e.target.value })}>
                {src?.fields.map((f) => (
                  <option key={f.k} value={f.k}>
                    {f.l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {w.viz === "pivot" && (
            <Field label="Columns">
              <NativeSelect value={w.dim2 ?? ""} onChange={(e) => set({ dim2: e.target.value })}>
                <option value="">Choose</option>
                {src?.fields.map((f) => (
                  <option key={f.k} value={f.k}>
                    {f.l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {grouped && dateDim && (
            <Field label="Date grouping">
              <NativeSelect value={w.grain ?? "month"} onChange={(e) => set({ grain: e.target.value })}>
                {GRAINS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="Measure">
            <NativeSelect value={w.agg ?? "count"} onChange={(e) => set({ agg: e.target.value })}>
              {AGG.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {w.agg && w.agg !== "count" && (
            <Field label="Of">
              <NativeSelect value={w.mf ?? ""} onChange={(e) => set({ mf: e.target.value })}>
                <option value="">Choose</option>
                {src?.fields
                  .filter((f) => (w.agg === "distinct" ? true : f.t === "num"))
                  .map((f) => (
                    <option key={f.k} value={f.k}>
                      {f.l}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
          )}
          {src?.dateField && (
            <Field label="Period">
              <NativeSelect value={w.period ?? "all"} onChange={(e) => set({ period: e.target.value })}>
                {PERIODS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {src?.dateField && custom && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="From">
                <Input type="date" value={w.from ?? ""} onChange={(e) => set({ from: e.target.value || undefined })} />
              </Field>
              <Field label="To">
                <Input type="date" value={w.to ?? ""} onChange={(e) => set({ to: e.target.value || undefined })} />
              </Field>
            </div>
          )}
          {grouped && (
            <Field label="Sort">
              <NativeSelect value={w.sort ?? "auto"} onChange={(e) => set({ sort: e.target.value })}>
                <option value="auto">Largest first (dates in order)</option>
                <option value="asc">Smallest first</option>
                <option value="label">A to Z</option>
              </NativeSelect>
            </Field>
          )}
          <Field label="Top">
            <Input
              type="number"
              min={0}
              max={50}
              value={w.top ?? 0}
              onChange={(e) => set({ top: Number(e.target.value) })}
            />
          </Field>
          <Field label="Width">
            <NativeSelect value={String(w.w ?? 6)} onChange={(e) => set({ w: Number(e.target.value) })}>
              {[3, 4, 6, 8, 12].map((n) => (
                <option key={n} value={n}>
                  {n === 12 ? "Full" : `${n}/12`}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Title (optional)">
            <Input value={w.title ?? ""} onChange={(e) => set({ title: e.target.value || undefined })} />
          </Field>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">
            Filters
            {filters.length > 1 && <span className="text-muted-foreground font-normal"> (all must match)</span>}
          </p>
          {filters.map((f, i) => {
            const fd = src?.fields.find((x) => x.k === f.f);
            const noValue = f.op === "empty" || f.op === "filled";
            return (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2">
                <NativeSelect aria-label="Field" value={f.f} onChange={(e) => setFilter(i, { f: e.target.value })}>
                  {src?.fields.map((x) => (
                    <option key={x.k} value={x.k}>
                      {x.l}
                    </option>
                  ))}
                </NativeSelect>
                <NativeSelect
                  aria-label="Condition"
                  value={f.op}
                  onChange={(e) => setFilter(i, { op: e.target.value })}
                >
                  {OPS.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
                <Input
                  aria-label="Value"
                  type={fd?.t === "date" && (f.op === "gt" || f.op === "lt") ? "date" : "text"}
                  placeholder={f.op === "in" ? "a, b, c" : "Value"}
                  disabled={noValue}
                  value={noValue ? "" : (f.v ?? "")}
                  onChange={(e) => setFilter(i, { v: e.target.value })}
                />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Remove filter"
                  onClick={() => setFilters((fs) => fs.filter((_, k) => k !== i))}
                >
                  <X className="size-4" />
                </Button>
              </div>
            );
          })}
          {filters.length < 10 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFilters((fs) => [...fs, { f: src?.fields[0]?.k ?? "", op: "is", v: "" }])}
            >
              <Plus /> Add filter
            </Button>
          )}
        </div>

        <DialogFooter>
          <Button disabled={pending || (w.viz === "pivot" && !w.dim2) || badDates} onClick={save}>
            {initial ? "Save" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Move a widget earlier or later on the screen. */
export function MoveWidget({ code, widgets, id, d }: { code: string; widgets: Widget[]; id: string; d: -1 | 1 }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const i = widgets.findIndex((x) => x.id === id);
  const j = i + d;
  if (i < 0 || j < 0 || j >= widgets.length) return null;
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label={d < 0 ? "Move earlier" : "Move later"}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const n = [...widgets];
          [n[i], n[j]] = [n[j], n[i]];
          const res = await saveWidgetsAction(code, n as never);
          if (!res.ok) toast.error(res.error);
          router.refresh();
        })
      }
    >
      {d < 0 ? <ArrowLeft className="size-4" /> : <ArrowRight className="size-4" />}
    </Button>
  );
}

/** Rename a screen. */
export function RenameScreen({ code, name }: { code: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(name);
  const [pending, start] = useTransition();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setV(name);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Rename
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename screen</DialogTitle>
        </DialogHeader>
        <Input value={v} onChange={(e) => setV(e.target.value)} maxLength={60} aria-label="Screen name" />
        <DialogFooter>
          <Button
            disabled={pending || !v.trim() || v.trim() === name}
            onClick={() =>
              start(async () => {
                const res = await renameBoardAction(code, v);
                if (!res.ok) toast.error(res.error);
                else {
                  setOpen(false);
                  router.refresh();
                }
              })
            }
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Uploaded data files, with delete (widgets that used a deleted file say so). */
export function DatasetList({ files }: { files: { id: string; name: string; rows: number }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!files.length) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Data files · {files.length}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Uploaded data files</DialogTitle>
        </DialogHeader>
        <ul className="divide-y rounded-md border">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-muted-foreground text-xs">{f.rows.toLocaleString()} rows</span>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Delete ${f.name}`}
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    if (!confirm(`Delete the data file "${f.name}"? Widgets that use it will stop showing data.`))
                      return;
                    const res = await deleteDatasetAction(f.id);
                    if (!res.ok) toast.error(res.error);
                    else toast.success("Data file deleted");
                    router.refresh();
                  })
                }
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
