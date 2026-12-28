import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { NativeSelect } from "@/components/forms/field";
import { ChallanUpload, MarkBilled } from "@/app/(dashboard)/ds/invoicing/_components/billing-controls";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { LinkNote, NoteUpload, UnlinkNote } from "@/app/(dashboard)/ds/invoicing/_components/note-controls";
import { Kpi, PageHeader, Panel } from "@/components/ds/domain/widgets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/ds/auth";
import { formatDay } from "@/lib/ds/format";
import { canSeeBilling, isPortalAdmin } from "@/lib/ds/permissions";
import { todayIn } from "@/lib/ds/tz";
import { BILLING_ACTS, billingPack, qLabel, type BillingAct } from "@/modules/ds/dnotes";
import { quarterOf } from "@/modules/ds/fleet/derive";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Invoicing" };

const PATH = "/ds/invoicing";

/**
 * Invoicing is the billing pack only: per quarter, the billable vehicles and all their delivery challans in one PDF.
 * The invoice itself is made outside the portal. Core9 admins only.
 */
export default async function InvoicingPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  if (!canSeeBilling(user)) redirect("/ds/dashboard");
  const canEdit = isPortalAdmin(user);
  const act = (sp(params, "act") in BILLING_ACTS ? sp(params, "act") : "services") as BillingAct;
  const openOnly = sp(params, "open") === "1";
  const wanted = sp(params, "q") || quarterOf(todayIn(user.client.timeZone));
  const { quarters, quarter: q, rows, all, notes } = await billingPack(user, act, wanted, openOnly);
  const query = `q=${q}&act=${act}${openOnly ? "&open=1" : ""}`;
  const withNote = rows.filter((r) => r.notes.length).length;
  const missing = rows.filter((r) => !r.notes.length);
  const stamped = all.filter((r) => r.billed).length;
  const unmatched = notes.filter((n) => !n.recordCodes.length);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Billing pack"
        actions={
          q ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild>
                <a href={`/api/v1/ds/billing/list?${query}`}>Download vehicle list (Excel)</a>
              </Button>
              <Button asChild>
                <a href={`/api/v1/ds/billing/challans?${query}`}>Download challans (one PDF)</a>
              </Button>
            </div>
          ) : undefined
        }
      />
      <p className="text-muted-foreground text-sm">
        The vehicles that can be billed for the quarter, and every delivery challan for them in one PDF. Services are
        one claim per vehicle per quarter (installed before the quarter began; a back-camera installation counts as a
        service; extra visits are not billed). The invoice itself is made outside the portal.
      </p>
      <BotPanel bot="billing" />
      <form action={PATH} className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Quarter</span>
          <NativeSelect name="q" defaultValue={q} className="w-36">
            {quarters.map((x) => (
              <option key={x.q} value={x.q}>
                {qLabel(x.q)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="space-y-1 text-sm">
          <span>Activity</span>
          <NativeSelect name="act" defaultValue={act} className="w-56">
            {Object.entries(BILLING_ACTS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="open" value="1" defaultChecked={openOnly} /> Only vehicles not yet billed
        </label>
        <button className="h-9 rounded-md border px-3 text-sm">Show</button>
      </form>
      <div className="num-strip">
        <Kpi label="Billable vehicles" value={rows.length} hint={q ? `${qLabel(q)} · ${BILLING_ACTS[act]}` : ""} />
        <Kpi label="With a delivery challan" value={withNote} tone="g" />
        <Kpi
          label="Missing a challan"
          value={missing.length}
          tone={missing.length ? "a" : ""}
          hint="Upload before billing"
        />
        <Kpi
          label="Marked as billed"
          value={stamped}
          hint={stamped ? `of ${all.length} in this list` : "Not stamped yet"}
        />
      </div>
      <ScreenWidgets counters={false} />
      {missing.length > 0 && (
        <Panel title={`Missing a delivery challan (${missing.length})`}>
          <p className="text-muted-foreground mb-2 text-xs">
            Upload the challan of each vehicle so the PDF is complete.
          </p>
          <ul className="divide-y">
            {missing.map((r) => (
              <li
                key={`${r.activity}-${r.vid}`}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm"
              >
                <span>
                  <span className="font-mono font-medium">{r.plate}</span>
                  <span className="text-muted-foreground ml-2 text-xs">
                    {r.activity ?? "Service"} ·{" "}
                    {r.visits
                      .split(", ")
                      .map((d) => formatDay(d))
                      .join(", ")}
                  </span>
                </span>
                {canEdit && <ChallanUpload record={r.id} plate={r.plate} />}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {q && canEdit && (
        <MarkBilled
          act={act}
          q={q}
          label={qLabel(q)}
          open={rows.filter((r) => !r.billed).length}
          missing={missing.filter((r) => !r.billed).length}
          stamped={stamped}
        />
      )}
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "Vehicle",
                  "Fleet",
                  "Transporter",
                  "Activity",
                  "Visit date(s)",
                  "Device serial",
                  "Delivery challan",
                  "Billed",
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.activity}-${r.vid}`}>
                  <TableCell>
                    <Link
                      href={`/ds/records/${encodeURIComponent(r.id)}`}
                      className="font-mono font-medium hover:underline"
                    >
                      {r.plate}
                    </Link>
                  </TableCell>
                  <TableCell>{r.fleet || "—"}</TableCell>
                  <TableCell>{r.transporter || "—"}</TableCell>
                  <TableCell>{r.activity ?? "Service"}</TableCell>
                  <TableCell className="text-xs">
                    {r.visits
                      .split(", ")
                      .map((d) => formatDay(d))
                      .join(", ")}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.device || "—"}</TableCell>
                  <TableCell>
                    {r.notes.length ? (
                      <div className="flex gap-1">
                        {r.notes.map((n) => (
                          <div key={n.code} className="flex flex-col items-center">
                            <a
                              href={`/api/v1/attachments/${n.attachmentId}?inline=1`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element -- private file route */}
                              <img
                                src={`/api/v1/attachments/${n.attachmentId}?inline=1`}
                                alt="Delivery challan"
                                className="h-12 w-16 rounded border object-cover"
                                loading="lazy"
                              />
                            </a>
                            {canEdit && (
                              <UnlinkNote
                                note={n.code}
                                record={n.recordCodes.find((c) => r.recIds.includes(c)) ?? r.id}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-amber-600">Missing</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.billed ? <Badge variant="secondary">Billed {formatDay(r.billed.at)}</Badge> : "—"}
                  </TableCell>
                </TableRow>
              ))}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={8} className="text-muted-foreground py-8 text-center">
                    {openOnly && all.length
                      ? "Every vehicle of this quarter is already marked as billed"
                      : "Nothing to bill for this quarter"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {canEdit && (
        <section className="space-y-2">
          <h2 className="font-medium">Upload delivery challans in bulk</h2>
          <p className="text-muted-foreground text-xs">
            A folder or file name with the plate and date (or DN__&lt;record&gt;__…) links each picture to its visit.
          </p>
          <NoteUpload />
        </section>
      )}
      {unmatched.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-medium">Delivery challans not linked to a record ({unmatched.length})</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {unmatched.map((n) => (
              <Card key={n.code} className="py-3">
                <CardContent className="space-y-2 px-3">
                  {/* eslint-disable-next-line @next/next/no-img-element -- private file route */}
                  <img
                    src={`/api/v1/attachments/${n.attachmentId}?inline=1`}
                    alt="Delivery challan"
                    className="h-32 w-full rounded border object-cover"
                    loading="lazy"
                  />
                  <p className="text-muted-foreground truncate text-xs">{n.files[0]}</p>
                  {canEdit && <LinkNote note={n.code} />}
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
