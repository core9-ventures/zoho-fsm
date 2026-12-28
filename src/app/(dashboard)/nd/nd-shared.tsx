import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { explain } from "@/lib/explain";
import { ND_STATUS_LABEL, type NdCheck, type NdTestStatus } from "@/modules/nd/nd.schema";

const TONE: Record<NdTestStatus, string> = {
  WAITING: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  OK: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  NOT_OK: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  ESCALATED: "border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300",
};

export function NdStatusBadge({ status }: { status: NdTestStatus }) {
  return (
    <Badge variant="outline" className={TONE[status]} {...explain("test", status)}>
      {ND_STATUS_LABEL[status]}
    </Badge>
  );
}

/** ✔ OK, ✖ a problem, … waiting. */
export function CheckIcon({ status }: { status: NdCheck["status"] }) {
  if (status === "OK") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-label="OK" />;
  if (status === "FAIL") return <XCircle className="size-4 shrink-0 text-red-600" aria-label="Problem" />;
  return <CircleDashed className="text-muted-foreground size-4 shrink-0" aria-label="Waiting" />;
}

/** "18 Dec 2026, 14:05" in the company's time zone. */
export const whenIn = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const fileUrl = (id: string, thumb = false) => `/api/v1/attachments/${id}?inline=1${thumb ? "&thumb=1" : ""}`;
