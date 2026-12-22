import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { ND_STATUS_LABEL, ndApi, type NdCheck, type NdOptions, type NdTestStatus } from "../../api/nd";

/** "3PL (PSW) (0706)" → { name: "3PL (PSW)", code: "0706" }; a name without a code in brackets stays whole. */
export function splitSite(full: string): { name: string; code: string | null } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(full);
  return m ? { name: m[1], code: m[2] } : { name: full, code: null };
}

/** Two letters for a round badge: "3PL (PSW)" → "3P", "SKP-4596" → "SK", "Ali Khan" → "AK". */
export function initials(name: string) {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? "?";
  const second = words[1]?.[0];
  return (first[0] + (second && /[A-Za-z]/.test(second) ? second : (first[1] ?? ""))).toUpperCase();
}

const BADGE_COLOURS = ["bg-emerald-600", "bg-sky-600", "bg-violet-600", "bg-amber-600", "bg-rose-600", "bg-teal-600", "bg-indigo-600", "bg-orange-600"];
/** One of a few calm colours per plant, so each plant's badge is recognisable (the same as on the web). */
export const badgeColour = (code: string) => BADGE_COLOURS[[...code].reduce((a, c) => a + c.charCodeAt(0), 0) % BADGE_COLOURS.length];

export function sizeText(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "18 Dec 2026, 14:05" in the company's time zone. */
export const whenIn = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const TONE: Record<NdTestStatus, string> = {
  WAITING: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  OK: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  NOT_OK: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  ESCALATED: "border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300",
};

export function NdStatusBadge({ status }: { status: NdTestStatus }) {
  return <span className={`inline-block rounded-md border px-1.5 py-0.5 text-xs font-medium ${TONE[status]}`}>{ND_STATUS_LABEL[status]}</span>;
}

/** ✔ OK, ✖ a problem, … waiting. */
export function CheckIcon({ status }: { status: NdCheck["status"] }) {
  if (status === "OK") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-label="OK" />;
  if (status === "FAIL") return <XCircle className="size-4 shrink-0 text-red-600" aria-label="Problem" />;
  return <CircleDashed className="text-muted-foreground size-4 shrink-0" aria-label="Waiting" />;
}

// The plant and vehicle lists change rarely: kept for a minute so moving between the ND screens is instant.
let cached: { at: number; data: NdOptions } | null = null;
let pending: Promise<NdOptions> | null = null;

export function loadNdOptions(fresh = false): Promise<NdOptions> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return Promise.resolve(cached.data);
  pending ??= ndApi
    .options()
    .then((data) => {
      cached = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Forget the lists (sign out). */
export const forgetNdOptions = () => {
  cached = null;
};
