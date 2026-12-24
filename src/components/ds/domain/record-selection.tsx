"use client";

import { createContext, useContext, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

type Row = { id: string; date: string; plate: string; type: string; status: string; transporter: string };
type Ctx = {
  sel: Set<string>;
  toggle: (id: string, on: boolean) => void;
  setAll: (ids: string[], on: boolean) => void;
};
const SelCtx = createContext<Ctx | null>(null);

/**
 * Select records in a list, then "Export selected" (legacy views.js:164-166 recTable bulkbar).
 */
export function RecordSelection({
  rows,
  canExport,
  children,
}: {
  rows: Row[];
  canExport: boolean;
  children: React.ReactNode;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const ctx: Ctx = {
    sel,
    toggle: (id, on) =>
      setSel((x) => {
        const n = new Set(x);
        if (on) n.add(id);
        else n.delete(id);
        return n;
      }),
    setAll: (ids, on) =>
      setSel((x) => {
        const n = new Set(x);
        for (const id of ids)
          if (on) n.add(id);
          else n.delete(id);
        return n;
      }),
  };
  const chosen = rows.filter((r) => sel.has(r.id));
  const exportCsv = () => {
    const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const csv = [
      "Record id,Date,Vehicle,Transporter,Activity,Status",
      ...chosen.map((r) => [r.id, r.date, r.plate, r.transporter, r.type, r.status].map(q).join(",")),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `selected-records-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  return (
    <SelCtx.Provider value={ctx}>
      {sel.size > 0 && (
        <div className="bg-muted/60 flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
          <b>{sel.size} selected</b>
          {canExport && (
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download /> Export selected
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>
            Clear
          </Button>
        </div>
      )}
      {children}
    </SelCtx.Provider>
  );
}

export function RecordBox({ id }: { id: string }) {
  const c = useContext(SelCtx);
  if (!c) return null;
  return (
    <input
      type="checkbox"
      aria-label={`Select ${id}`}
      checked={c.sel.has(id)}
      onChange={(e) => c.toggle(id, e.target.checked)}
    />
  );
}

export function RecordAllBox({ ids }: { ids: string[] }) {
  const c = useContext(SelCtx);
  if (!c) return null;
  return (
    <input
      type="checkbox"
      aria-label="Select all on this page"
      checked={ids.length > 0 && ids.every((i) => c.sel.has(i))}
      onChange={(e) => c.setAll(ids, e.target.checked)}
    />
  );
}
