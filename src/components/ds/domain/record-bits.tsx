import { Badge } from "@/components/ui/badge";
import { plain } from "@/lib/ds/labels";
import { explain } from "@/lib/explain";
import { cn } from "@/lib/ds/utils";

const TYPE_CLASS: Record<string, string> = {
  "New Installation": "bg-violet-600/15 text-violet-700 dark:text-violet-300",
  Reinstallation: "bg-violet-600/15 text-violet-700 dark:text-violet-300",
  "Device Replacement": "bg-sky-600/15 text-sky-700 dark:text-sky-300",
  "Device Removal": "bg-muted text-muted-foreground",
  Service: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300",
  "Redo Service": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

/**
 * Record type tag (old portal: typeTag). For a service visit the tag follows the quarterly rule, not the type it was
 * logged with: the first visit of a vehicle in a quarter is "Service", every later one "Redo Service".
 */
export function TypeBadge({ type, role }: { type: string; role?: string | null }) {
  const shown =
    (type === "Service" || type === "Redo Service") && role ? (role === "Redo" ? "Redo Service" : "Service") : type;
  return (
    <Badge className={cn("border-0", TYPE_CLASS[shown] ?? "bg-muted text-foreground")} {...explain("visit", shown)}>
      {plain(shown)}
    </Badge>
  );
}

/** "Service" / "Redo" role of a service visit in its quarter (old portal: roleTag). */
export function RoleBadge({ role }: { role?: string | null }) {
  if (!role) return null;
  return (
    <Badge variant="outline" className="text-xs" {...explain("visit", role === "Redo" ? "Redo Service" : "Service")}>
      {role === "Redo" ? "Extra visit" : "Quarterly service"}
    </Badge>
  );
}

export function TamperTags({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {items.map((t) => (
        <Badge key={t} className="border-0 bg-red-600/15 text-xs text-red-700 dark:text-red-300">
          {t}
        </Badge>
      ))}
    </span>
  );
}

/** Label/value grid (old portal: .kv). */
export function KV({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-muted-foreground text-xs">{k}</dt>
          <dd className="text-sm">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
