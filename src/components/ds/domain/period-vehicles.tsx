"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

export type PeriodVehicle = {
  plate: string;
  transporter: string;
  region: string;
  fleet: string;
  dates: string;
  device: string;
};

/** "Vehicles done in this period": a list of the vehicles behind the page's numbers, downloadable as a CSV file. */
export function PeriodVehicles({
  title,
  vehicles,
  fileName,
  showDevice = true,
}: {
  title: string;
  vehicles: PeriodVehicle[];
  fileName: string;
  showDevice?: boolean;
}) {
  const head = ["Vehicle", "Transporter", "Region", "Fleet", "Visit date(s)", ...(showDevice ? ["Device"] : [])];
  const rows = vehicles.map((v) => [
    v.plate,
    v.transporter,
    v.region,
    v.fleet,
    v.dates,
    ...(showDevice ? [v.device] : []),
  ]);
  const download = () => {
    const esc = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
    const csv = [head, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <details className="rounded-lg border">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm font-medium">
        {title} <span className="text-muted-foreground font-normal">({vehicles.length})</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="ml-auto gap-1"
          disabled={!vehicles.length}
          onClick={(e) => {
            e.preventDefault();
            download();
          }}
        >
          <Download className="size-4" /> Download
        </Button>
      </summary>
      {vehicles.length ? (
        <div className="max-h-96 overflow-auto border-t">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 sticky top-0 text-xs">
              <tr>
                {head.map((h) => (
                  <th key={h} className="px-3 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 300).map((r, i) => (
                <tr key={i} className="border-t">
                  {r.map((c, j) => (
                    <td key={j} className={`px-3 py-1.5 ${j === 0 ? "font-mono" : ""}`}>
                      {c || "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 300 && (
            <p className="text-muted-foreground px-3 py-2 text-xs">
              First 300 shown; the download has all {rows.length}.
            </p>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground border-t px-3 py-3 text-sm">No vehicles in this period.</p>
      )}
    </details>
  );
}
