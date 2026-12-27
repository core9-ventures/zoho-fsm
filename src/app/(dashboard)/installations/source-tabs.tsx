import Link from "next/link";

/**
 * Operations › Installations shows two sources side by side, each untouched by the other: FieldServe's own installation
 * records (technician app) and DriveSense clients' install visits (ds-job merge, read from DriveSense).
 */
export function SourceTabs({ current }: { current: "fsm" | "ds" }) {
  const tabs = [
    { key: "fsm", label: "Technician app", href: "/installations" },
    { key: "ds", label: "DriveSense clients", href: "/installations/drivesense" },
  ] as const;
  return (
    <nav aria-label="Source" className="bg-muted inline-flex rounded-lg p-1">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? "page" : undefined}
          className={`rounded-md px-4 py-1.5 text-sm font-medium ${
            t.key === current ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
