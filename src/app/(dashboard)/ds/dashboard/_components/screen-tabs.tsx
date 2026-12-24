import Link from "next/link";
import { NewScreen } from "@/app/(dashboard)/ds/dashboard/_components/board-editor";
import { cn } from "@/lib/ds/utils";

/** The ready-made dashboard plus the person's shared and personal screens (legacy builder.js screens bar). */
export function ScreenTabs({
  boards,
  current,
  canShare,
}: {
  boards: { code: string; name: string; ownerId: string | null }[];
  current: string;
  canShare: boolean;
}) {
  const tab = (href: string, label: string, on: boolean, personal = false) => (
    <Link
      key={href}
      href={href}
      className={cn(
        "rounded-full border px-3 py-1 text-xs",
        on ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent",
      )}
    >
      {label}
      {personal && <span className="ml-1 opacity-60">· mine</span>}
    </Link>
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tab("/ds/dashboard", "Dashboard", current === "")}
      {boards.map((b) => tab(`/ds/dashboard/screens/${b.code}`, b.name, current === b.code, b.ownerId !== null))}
      <NewScreen canShare={canShare} />
    </div>
  );
}
