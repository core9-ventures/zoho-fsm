import Link from "next/link";
import { Panel, StatusBadge } from "@/components/ds/domain/widgets";
import { formatDay } from "@/lib/ds/format";
import type { ZohoTicketRow } from "@/modules/ds/integrations/zoho-tickets";

/** Zoho tickets of a module: plate, date and status (no ticket text, no Zoho links). */
export function ZohoTickets({
  title,
  open,
  closed,
  rows,
  vehicleHref,
}: {
  title: string;
  open: number;
  closed: number;
  rows: ZohoTicketRow[];
  vehicleHref: (plate: string) => string;
}) {
  return (
    <Panel title={title} extra={`${open} open · ${closed} closed`}>
      {rows.length ? (
        <ul className="divide-y text-sm">
          {rows.slice(0, 50).map((t) => (
            <li key={t.code} className="flex items-center gap-3 py-1.5">
              <Link href={vehicleHref(t.plate)} className="font-mono font-medium hover:underline">
                {t.plate || "—"}
              </Link>
              <span className="text-muted-foreground text-xs">{formatDay(t.date)}</span>
              <span className="ml-auto">
                <StatusBadge status={t.status === "Closed" ? "Closed" : "Open"} of="ticket" />
              </span>
              {t.closed && <span className="text-muted-foreground text-xs">closed {formatDay(t.closed)}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">No tickets from Zoho yet.</p>
      )}
    </Panel>
  );
}
