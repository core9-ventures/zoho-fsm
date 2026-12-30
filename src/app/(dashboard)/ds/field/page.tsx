import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Wrench } from "lucide-react";
import { EntryTypes } from "@/components/ds/domain/entry-types";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { RagBadge, StatusBadge } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { formatDay } from "@/lib/ds/format";
import { canWriteRecords } from "@/lib/ds/permissions";
import { supportStaff } from "@/lib/ds/role-titles";
import { loadNotes, notesByRecord } from "@/modules/ds/dnotes";
import { loadFleet } from "@/modules/ds/fleet";
import { assignedTo, assignedVisits } from "@/modules/ds/records/records.assigned";
import { reqEvidence } from "@/modules/ds/records/records.rules";

export const metadata: Metadata = { title: "My work" };

const SHOW = 25;

/**
 * My work: the to-do page of field staff, in plain words. What is still to do this quarter, visits that need a
 * challan or photos, and open tampering cases. (Phones open here too.)
 */
export default async function MyWorkPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  // Support and Control Tower staff work the tampering cases, not field visits.
  if (supportStaff(user.roleTitle)) redirect("/ds/service?tab=tampering");
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const canCreate = canWriteRecords(user);
  const region = sp(params, "region");

  // 1. Vehicles still to service this quarter (in the chosen region).
  const due = fleet.fVehicles.filter((v) => v.dueQ && !v.servicedQ);
  const regions = [...new Set(due.map((v) => v.region).filter(Boolean))].sort();
  const todo = due
    .filter((v) => !region || v.region === region)
    .sort((a, b) => (a.rag === b.rag ? a.plate.localeCompare(b.plate) : a.rag === "r" ? -1 : 1));

  // 2. My recent visits that still need the delivery challan or the required photos.
  const cutoff = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const mine = fleet.fRecords.filter(
    (r) =>
      r.status === "Submitted" &&
      (r.module === "Service" || r.module === "Installation") &&
      (r.date ?? "") >= cutoff &&
      fleet.recordExtra.get(r.id)?.createdById === user.id,
  );
  const [atts, notes] = mine.length
    ? await Promise.all([
        db.attachment.findMany({
          where: { entityType: "RECORD", entityId: { in: mine.map((r) => r.id) } },
          select: { entityId: true, category: true },
        }),
        loadNotes(db),
      ])
    : [[], []];
  const cats = new Map<string, Set<string>>();
  for (const a of atts)
    (cats.get(a.entityId) ?? cats.set(a.entityId, new Set()).get(a.entityId)!).add(a.category ?? "");
  const byRec = notesByRecord(notes);
  const fix = mine
    .map((r) => {
      const have = cats.get(r.id) ?? new Set<string>();
      const linked = Object.keys(r.links ?? {}).length > 0;
      const photos = linked ? [] : reqEvidence({ tampering: r.tampering }).filter((c) => !have.has(c));
      const challan = !(byRec.get(r.id)?.length || have.has("Delivery challan"));
      return { r, photos, challan };
    })
    .filter((x) => x.photos.length || x.challan)
    .sort((a, b) => (b.r.date ?? "").localeCompare(a.r.date ?? ""));

  // 3. Open tampering cases.
  const cases = fleet.fCases.filter((c) => c.status !== "Closed");
  const drafts = fleet.fRecords
    .filter((r) => r.status !== "Submitted")
    .filter((r) => {
      const x = fleet.recordExtra.get(r.id);
      return (!x?.createdById || x.createdById === user.id) && !assignedTo(x?.extra);
    })
    .slice(0, 10);

  const assigned = await assignedVisits(user);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{user.client.name}</p>
        <h1 className="text-2xl font-semibold tracking-tight">My work</h1>
        <p className="text-muted-foreground text-sm">What still needs doing. Tap a vehicle to log a visit.</p>
      </div>

      {canCreate && (
        <section className="space-y-2">
          <h2 className="font-medium">New entry</h2>
          <EntryTypes hrefOf={(key) => `/ds/visit?entry=${encodeURIComponent(key)}`} />
        </section>
      )}

      {assigned.length > 0 && (
        <section className="border-primary/50 rounded-xl border">
          <h2 className="border-b px-4 py-3 font-medium">
            Assigned to you <span className="text-muted-foreground font-normal">{assigned.length}</span>
          </h2>
          <ul className="divide-y">
            {assigned.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-medium">{r.plate}</div>
                  <div className="text-muted-foreground text-xs">
                    {r.type}
                    {r.date && ` · ${formatDay(r.date.toISOString().slice(0, 10))}`}
                    {r.time && `, ${r.time}`}
                    {user.clients.length > 1 && ` · ${r.customer.name}`}
                    {r.notes && ` · ${r.notes}`}
                  </div>
                </div>
                {r.customerId === user.client.id ? (
                  <Button asChild size="sm">
                    <Link href={`/ds/records/${encodeURIComponent(r.code)}/edit`}>Open</Link>
                  </Button>
                ) : (
                  <span className="text-muted-foreground text-xs">Pick {r.customer.name} at the top to open it</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <h2 className="font-medium">
            Still to service this quarter <span className="text-muted-foreground font-normal">{todo.length}</span>
          </h2>
          {regions.length > 1 && (
            <div className="ml-auto flex flex-wrap gap-1 text-xs">
              {["", ...regions].map((rg) => (
                <Link
                  key={rg || "all"}
                  href={rg ? `/ds/field?region=${encodeURIComponent(rg)}` : "/ds/field"}
                  className={`rounded-full border px-2.5 py-1 ${rg === region ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent"}`}
                >
                  {rg || "All regions"}
                </Link>
              ))}
            </div>
          )}
        </div>
        {todo.length ? (
          <ul className="divide-y">
            {todo.slice(0, SHOW).map((v) => (
              <li key={v.id} className="flex items-center gap-3 px-4 py-2.5">
                <Link href={`/ds/fleet/${encodeURIComponent(v.id)}`} className="min-w-0 flex-1">
                  <div className="font-mono font-medium">{v.plate}</div>
                  <div className="text-muted-foreground truncate text-xs">
                    {[v.transporter, v.region].filter(Boolean).join(" · ") || "—"}
                  </div>
                </Link>
                <RagBadge rag={v.rag} />
                {canCreate && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/ds/records/new?type=Service&vid=${encodeURIComponent(v.id)}`}>
                      <Wrench /> Log
                    </Link>
                  </Button>
                )}
              </li>
            ))}
            {todo.length > SHOW && (
              <li className="px-4 py-2.5 text-sm">
                <Link href="/ds/service?tab=cycle&done=no" className="text-primary">
                  See all {todo.length}
                </Link>
              </li>
            )}
          </ul>
        ) : (
          <p className="text-muted-foreground px-4 py-6 text-center text-sm">
            Nothing left to service{region ? ` in ${region}` : ""} this quarter. Well done.
          </p>
        )}
      </section>

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-3 font-medium">
          My visits missing a challan or photos <span className="text-muted-foreground font-normal">{fix.length}</span>
        </h2>
        {fix.length ? (
          <ul className="divide-y">
            {fix.slice(0, SHOW).map(({ r, photos, challan }) => (
              <li key={r.id}>
                <Link
                  href={`/ds/records/${encodeURIComponent(r.id)}`}
                  className="hover:bg-accent flex items-center gap-3 px-4 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-medium">{r.plate}</div>
                    <div className="text-muted-foreground text-xs">
                      {r.type} · {formatDay(r.date ?? null)}
                    </div>
                  </div>
                  <span className="text-xs text-amber-700 dark:text-amber-300">
                    {[challan && "Delivery challan", photos.length && `${photos.join(", ")} photo`]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground px-4 py-6 text-center text-sm">All your recent visits are complete.</p>
        )}
      </section>

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-3 font-medium">
          Open tampering cases <span className="text-muted-foreground font-normal">{cases.length}</span>
        </h2>
        {cases.length ? (
          <ul className="divide-y">
            {cases.slice(0, SHOW).map((c) => (
              <li key={c.id}>
                <Link href="/ds/service?tab=tampering" className="hover:bg-accent flex items-center gap-3 px-4 py-2.5">
                  <AlertTriangle className="size-4 text-red-600" />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-medium">{c.plate}</div>
                    <div className="text-muted-foreground text-xs">
                      {formatDay(c.date)} · {c.tampering.join(", ") || "Tampering reported"}
                    </div>
                  </div>
                  <span className="text-xs text-red-600">
                    {c.src === "Reported, no visit recorded" ? "Needs a visit" : "Open"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground px-4 py-6 text-center text-sm">No open tampering cases.</p>
        )}
      </section>

      {drafts.length > 0 && (
        <section className="rounded-xl border">
          <h2 className="border-b px-4 py-3 font-medium">
            My drafts <span className="text-muted-foreground font-normal">{drafts.length}</span>
          </h2>
          <ul className="divide-y">
            {drafts.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/ds/records/${encodeURIComponent(r.id)}`}
                  className="hover:bg-accent flex items-center gap-3 px-4 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-medium">{r.plate}</div>
                    <div className="text-muted-foreground text-xs">
                      {r.type} · {formatDay(r.date ?? null)}
                    </div>
                  </div>
                  <StatusBadge status={r.status} of="record" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
