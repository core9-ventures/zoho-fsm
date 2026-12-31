import type { Metadata } from "next";
import Link from "next/link";
import { EmailSchedules } from "./email-schedules";
import { dbFor, requireBuiltinRole, requireUser } from "@/lib/auth";
import { mailSettings } from "@/lib/mail";
import { formatIn } from "@/lib/tz";
import { reportEmailsService } from "@/modules/report-emails";

export const metadata: Metadata = { title: "Scheduled emails" };
export const dynamic = "force-dynamic";

export default async function ScheduledEmailsPage() {
  const user = await requireUser();
  requireBuiltinRole(user, ["ADMIN", "SUPER_ADMIN"]);
  const db = dbFor(user);
  const [rows, customers, zone] = await Promise.all([
    reportEmailsService.list(db, user),
    reportEmailsService.customers(db, user),
    reportEmailsService.zone(db, user),
  ]);
  const mail = mailSettings();

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Scheduled emails</h1>
        <p className="text-muted-foreground max-w-2xl text-sm">
          Send a client&apos;s vehicle health report by itself, to the people you choose. Each email holds one client only.
        </p>
      </div>
      {mail ? (
        <p className="text-muted-foreground text-sm">Sent from {mail.from}.</p>
      ) : (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          Email is not connected yet, so nothing is sent.{" "}
          <Link href="/settings/connections" className="font-medium underline">
            Set it up in Connections
          </Link>
        </p>
      )}
      <EmailSchedules
        zone={zone}
        myEmail={user.email}
        customers={customers}
        rows={rows.map((r) => ({
          id: r.id,
          customerId: r.customerId,
          customer: r.customer.name,
          recipients: r.recipients,
          days: r.days,
          time: r.time,
          withFile: r.withFile,
          isActive: r.isActive,
          last: r.lastAt && { ok: !!r.lastOk, note: r.lastNote ?? "", at: formatIn(r.lastAt, zone) },
        }))}
      />
    </div>
  );
}
