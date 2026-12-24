import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/ds/auth";
import { toVerify } from "@/modules/ds/copilot";
import { loadFleet } from "@/modules/ds/fleet";

export const metadata: Metadata = { title: "To verify" };

/** Records the chatbot drafted from messages (legacy verifyList). */
export default async function ToVerifyPage() {
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const rows = toVerify(fleet);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader eyebrow="Field work" title={`To verify · ${rows.length}`} />
      <p className="text-muted-foreground text-sm">
        Records the chatbot drafted from messages. Open each one, check the details, add photos and signatures, then
        submit. Archive any that are wrong.
      </p>
      {rows.length ? (
        <ul className="divide-y rounded-xl border">
          {rows.map((r) => {
            const extra = fleet.recordExtra.get(r.id);
            return (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm">
                    <span className="font-mono font-medium">{r.plate}</span> · {r.type} · {r.date}
                    {r.newDevice || r.device ? <span className="font-mono"> · {r.newDevice || r.device}</span> : null}
                  </div>
                  <p className="text-muted-foreground truncate text-xs">{(extra?.chatText ?? "").slice(0, 160)}</p>
                </div>
                <Button asChild size="sm">
                  <Link href={`/ds/records/${encodeURIComponent(r.id)}/edit`}>Verify</Link>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground rounded-xl border p-6 text-center text-sm">Nothing waiting.</p>
      )}
    </div>
  );
}
