import type { Metadata } from "next";
import Link from "next/link";
import { DecideButtons } from "./decide-buttons";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { isTopAdmin } from "@/lib/roles";
import { formatIn } from "@/lib/tz";
import { companiesService } from "@/modules/companies";
import { photoChangesService, type PhotoChangeRow } from "@/modules/photo-changes";

export const metadata: Metadata = { title: "Picture changes" };

function Picture({ id, label }: { id: string; label: string }) {
  const url = `/api/v1/attachments/${id}?inline=1`;
  return (
    <figure className="min-w-0 flex-1">
      <a href={url} target="_blank" rel="noreferrer" className="bg-muted block overflow-hidden rounded-md border">
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API URL */}
        <img src={url} alt={label} className="h-64 w-full object-contain" />
      </a>
      <figcaption className="text-muted-foreground mt-1 text-xs">{label}</figcaption>
    </figure>
  );
}

/** Pictures technicians want to change on finished records: old and new side by side. */
export default async function PhotoChangesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/installations");
  const db = dbFor(user);
  const history = (await searchParams).show === "decided";
  const [rows, { timeZone }] = await Promise.all([photoChangesService.list(db, !history), companiesService.getSettings(db, user)]);
  const at = (iso: string) => formatIn(new Date(iso), timeZone, "d MMM, HH:mm");
  const tab = (label: string, href: string, on: boolean) => (
    <Link href={href} aria-current={on ? "page" : undefined} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${on ? "border-primary" : "text-muted-foreground hover:text-foreground border-transparent"}`}>
      {label}
    </Link>
  );
  const result = (r: PhotoChangeRow) => (
    <div className="text-sm">
      <Badge variant={r.status === "APPROVED" ? "secondary" : "outline"}>{r.status === "APPROVED" ? "Approved" : "Not approved"}</Badge>
      <span className="text-muted-foreground ml-2">
        {r.decidedBy}
        {r.decidedAt && `, ${at(r.decidedAt)}`}
        {r.note && `: ${r.note}`}
      </span>
    </div>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Picture changes</h1>
        <p className="text-muted-foreground text-sm">A technician sent a new picture for a finished record. The old one stays until an admin approves.</p>
      </div>
      <nav aria-label="Picture changes" className="flex gap-1 border-b">
        {tab("Waiting", "/installations/photo-changes", !history)}
        {tab("Decided", "/installations/photo-changes?show=decided", history)}
      </nav>
      {rows.length === 0 && <p className="text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">{history ? "Nothing was decided yet." : "No picture change is waiting."}</p>}
      {rows.map((r) => (
        <Card key={r.id}>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                {r.record ? (
                  <Link href={r.record.href} className="font-medium hover:underline">
                    {r.record.title}
                  </Link>
                ) : (
                  <span className="font-medium">Record removed</span>
                )}
                <p className="text-muted-foreground text-sm">{[r.record?.note, r.label].filter(Boolean).join(" · ")}</p>
              </div>
              <p className="text-muted-foreground text-sm">
                {r.requestedBy}, {at(r.requestedAt)}
              </p>
            </div>
            <p className="text-sm">Reason: {r.reason}</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              {r.status !== "APPROVED" && <Picture id={r.oldId} label="On the record" />}
              <Picture id={r.newId} label={r.status === "APPROVED" ? "On the record now" : "New picture"} />
            </div>
            {r.status !== "PENDING" ? result(r) : isTopAdmin(user) ? <DecideButtons id={r.id} /> : <p className="text-muted-foreground text-sm">Waiting for an admin.</p>}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
