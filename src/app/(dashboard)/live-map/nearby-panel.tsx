"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { NEARBY_KM, NEARBY_LABEL, type NearbyVehicle } from "@/modules/field/field.schema";
import { assignNearbyAction, nearbyVehiclesAction } from "@/modules/field/nearby.actions";

const FILTERS = [
  { key: "ALL", label: "All" },
  { key: "REDO", label: "Redo" },
  { key: "SERVICE", label: "Service" },
] as const;

/** The vehicles around the chosen technician that need a visit, each with a button to give it to them. */
export function NearbyPanel({
  tech,
  ago,
  onRows,
  onFocus,
  onClose,
}: {
  tech: { id: string; name: string };
  ago: (iso: string) => string;
  onRows: (rows: NearbyVehicle[]) => void;
  onFocus: (id: string) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<NearbyVehicle[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("ALL");
  const [giving, setGiving] = useState<string | null>(null);
  const [, start] = useTransition();

  useEffect(() => {
    let on = true;
    void nearbyVehiclesAction(tech.id).then((res) => {
      if (!on) return;
      if (res.ok) setRows(res.data);
      else setError(res.error);
    });
    return () => {
      on = false;
    };
  }, [tech.id]);

  const shown = (rows ?? []).filter((v) => filter === "ALL" || (filter === "SERVICE") === (v.kind === "SERVICE"));
  // The map shows what the list shows.
  const ids = shown.map((v) => v.id).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onRows(shown), [ids]);

  const give = (v: NearbyVehicle) => {
    if (!window.confirm(`Give ${v.plate} (${NEARBY_LABEL[v.kind].toLowerCase()}) to ${tech.name}?`)) return;
    setGiving(v.id);
    start(async () => {
      const res = await assignNearbyAction({ technicianId: tech.id, vehicleId: v.id, kind: v.kind });
      setGiving(null);
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.data.message);
      setRows((all) => (all ?? []).filter((x) => x.id !== v.id));
    });
  };

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <h2 className="text-sm font-semibold">Vehicles near {tech.name}</h2>
        <span className="text-muted-foreground text-xs">Need a visit, within {NEARBY_KM} km, nearest first</span>
        <div className="ml-auto flex items-center gap-1">
          {FILTERS.map((f) => (
            <Button key={f.key} size="sm" variant={filter === f.key ? "default" : "ghost"} onClick={() => setFilter(f.key)}>
              {f.label}
            </Button>
          ))}
          <Button size="icon" variant="ghost" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        </div>
      </div>
      {error ? (
        <p className="text-destructive p-6 text-center text-sm">{error}</p>
      ) : !rows ? (
        <p className="text-muted-foreground flex items-center justify-center gap-2 p-6 text-sm">
          <Loader2 className="size-4 animate-spin" /> Looking for vehicles
        </p>
      ) : !shown.length ? (
        <p className="text-muted-foreground p-6 text-center text-sm">No vehicle near {tech.name} needs a visit.</p>
      ) : (
        <ul className="max-h-96 divide-y overflow-y-auto">
          {shown.map((v) => (
            <li key={v.id} className="flex items-center gap-3 px-3 py-2.5">
              <button type="button" onClick={() => onFocus(v.id)} className="min-w-0 flex-1 text-left">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium">{v.plate}</span>
                  <Badge variant="outline" className={cn(v.kind !== "SERVICE" && "border-red-500 text-red-600")}>
                    {NEARBY_LABEL[v.kind]}
                  </Badge>
                  <span className="text-sm">{v.km} km</span>
                </span>
                <span className="text-muted-foreground block text-xs">
                  {[v.customer, v.transporter, ...v.why].filter(Boolean).join(" · ")} · was there {ago(v.seenAt)}
                </span>
              </button>
              <Button size="sm" variant="outline" disabled={giving !== null} onClick={() => give(v)}>
                {giving === v.id ? <Loader2 className="animate-spin" /> : <UserPlus />} Assign
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
