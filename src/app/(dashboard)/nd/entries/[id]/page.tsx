import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileText, MessagesSquare } from "lucide-react";
import { RetestButton } from "./retest-button";
import { CheckIcon, NdStatusBadge, fileUrl, whenIn } from "../../nd-shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { ND_ENTRY_FILES, ndService, ndSourceIsLive, type NdCheck, type NdEntrySlot } from "@/modules/nd";

export const metadata: Metadata = { title: "Vehicle test · ND" };

export default async function NdEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER", "GATE_STAFF"]);
  requirePagePermission(user, "/nd/entries");
  const db = dbFor(user);
  const [e, company, config] = await Promise.all([
    ndService.getEntry(db, user, id),
    db.company.findFirst({ select: { timeZone: true } }),
    ndService.testConfig(db),
  ]);
  const tz = company?.timeZone || "Asia/Karachi";
  const checks: NdCheck[] = e.checks.length
    ? e.checks
    : config.checks.filter((c) => c.enabled).map((c) => ({ key: c.key, label: c.label, status: "WAIT" }));

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link href="/nd/entries" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
        <ArrowLeft className="size-4" /> Vehicle entries
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
            {e.vehicleNo} <NdStatusBadge status={e.testStatus} />
          </h1>
          <p className="text-muted-foreground text-sm">
            {e.siteName} · {e.transporter ?? "Unknown transporter"} · device {e.deviceId ?? "—"} · {whenIn(e.createdAt, tz)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href={`/nd/chat?site=${encodeURIComponent(e.site)}`}>
              <MessagesSquare /> Open chat
            </Link>
          </Button>
          {e.testStatus !== "OK" && <RetestButton id={e.id} />}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Vehicle test · try {e.attempts} of {config.maxTries}
            {e.testedAt && <span className="text-muted-foreground ml-2 text-sm font-normal">last run {whenIn(e.testedAt, tz)}</span>}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="divide-y rounded-md border">
            {checks.map((c) => (
              <li key={c.key} className="flex items-start gap-3 px-3 py-2 text-sm">
                <CheckIcon status={c.status} />
                <div className="min-w-0">
                  <p>{c.label}</p>
                  {c.note && <p className="text-destructive text-xs">{c.note}</p>}
                </div>
              </li>
            ))}
          </ul>
          {e.result && (
            <p className="rounded-md border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm">
              {e.result}
              {e.testStatus === "ESCALATED" && " Call the site."}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            {ndSourceIsLive()
              ? "Live test on DriveSense. Camera angle and Hetu fleet have no API yet, so the Core9 team checks them by hand."
              : "Dummy test: DriveSense is not set up, so results come from the dummy vehicle list."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Files</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(ND_ENTRY_FILES) as NdEntrySlot[]).map((slot) => {
            // The newest file of the slot (a screenshot test keeps one screenshot per try).
            const f = e.files.findLast((x) => x.slot === slot);
            if (slot === "IVEHICLE" && !f) return null;
            return (
              <div key={slot} className="space-y-1.5">
                <p className="text-sm font-medium">{ND_ENTRY_FILES[slot]}</p>
                {!f ? (
                  <p className="text-muted-foreground text-sm">Not added.</p>
                ) : f.kind === "PHOTO" ? (
                  <a href={fileUrl(f.id)} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fileUrl(f.id, true)} alt={ND_ENTRY_FILES[slot]} className="max-h-56 rounded-md border object-contain" />
                  </a>
                ) : (
                  <a href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm underline">
                    <FileText className="size-4" /> {f.fileName}
                  </a>
                )}
              </div>
            );
          })}
          {e.note && <p className="text-sm sm:col-span-2">Note: {e.note}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
