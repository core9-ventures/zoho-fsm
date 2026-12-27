import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AskForm } from "./ask-form";
import { PageHeader, Panel } from "@/components/ds/domain/widgets";
import { Badge } from "@/components/ui/badge";
import { requireUser } from "@/lib/ds/auth";
import { isCustomer } from "@/lib/ds/roles";
import { formatIn } from "@/lib/tz";
import { askService } from "@/modules/ds/ask/ask.service";

export const metadata: Metadata = { title: "Ask for a visit" };

type Sent = Awaited<ReturnType<typeof askService.mine>>[number];

/** Where a request stands, in the client's words. */
function stateOf(r: Sent) {
  if (r.status === "CANCELLED" || r.job === "CANCELLED") return "Cancelled";
  if (r.job === "COMPLETED" || r.job === "CLOSED") return "Done";
  return r.job || r.status === "CONVERTED" ? "Being planned" : "Received";
}

/** A client's own people send a request to Core9 here and see where it stands. Core9 has its own Service requests page. */
export default async function AskPage() {
  const user = await requireUser();
  if (!isCustomer(user)) redirect("/requests");
  const [vehicles, sent] = await Promise.all([askService.vehicles(user), askService.mine(user)]);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Ask for a visit" note="Your request goes straight to the Core9 team." />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="New request">
          <AskForm vehicles={vehicles} today={formatIn(new Date(), user.client.timeZone, "yyyy-MM-dd")} />
        </Panel>
        <Panel title="Sent by you">
          {sent.length === 0 ? (
            <p className="text-muted-foreground text-sm">You have not sent a request yet.</p>
          ) : (
            <ul className="divide-y">
              {sent.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{r.title}</span>
                    <span className="text-muted-foreground block text-xs">
                      {r.number}, sent {formatIn(r.createdAt, user.client.timeZone, "d MMM yyyy")}
                    </span>
                  </span>
                  <Badge variant="secondary">{stateOf(r)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
