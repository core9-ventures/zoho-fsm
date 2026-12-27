import { AlertTriangle, Cpu, RefreshCw, RotateCcw, Trash2, Wrench, Zap } from "lucide-react";
import Link from "next/link";

/** Every kind of entry a technician can log. "Tampering" is a service visit that opens on its tampering list. */
export const ENTRY_TYPES = [
  { key: "Service", type: "Service", label: "Service", sub: "Routine visit", icon: Wrench },
  { key: "Redo Service", type: "Redo Service", label: "Redo", sub: "Fix it again", icon: RefreshCw },
  { key: "New Installation", type: "New Installation", label: "Installation", sub: "Fit a device", icon: Zap },
  { key: "Reinstallation", type: "Reinstallation", label: "Reinstallation", sub: "Fit it back", icon: RotateCcw },
  { key: "Device Replacement", type: "Device Replacement", label: "Replacement", sub: "Swap the device", icon: Cpu },
  { key: "Device Removal", type: "Device Removal", label: "Uninstallation", sub: "Take the device out", icon: Trash2 },
  { key: "Tampering", type: "Service", label: "Tampering", sub: "Report damage", icon: AlertTriangle },
] as const;
export type EntryKey = (typeof ENTRY_TYPES)[number]["key"];

export const entryHref = (key: EntryKey, vid: string) => {
  const e = ENTRY_TYPES.find((x) => x.key === key)!;
  return `/ds/records/new?type=${encodeURIComponent(e.type)}&vid=${encodeURIComponent(vid)}${key === "Tampering" ? "#tampering" : ""}`;
};

/** One button per entry type. */
export function EntryTypes({ hrefOf, subOf }: { hrefOf: (key: EntryKey) => string; subOf?: (key: EntryKey) => string | undefined }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {ENTRY_TYPES.map(({ key, label, sub, icon: Icon }) => (
        <Link key={key} href={hrefOf(key)} className="hover:bg-accent flex min-h-20 flex-col justify-between gap-1 rounded-xl border p-3">
          <Icon className="text-primary size-5" />
          <span className="text-sm font-medium">{label}</span>
          <span className="text-muted-foreground text-xs">{subOf?.(key) ?? sub}</span>
        </Link>
      ))}
    </div>
  );
}
