import type { Metadata } from "next";
import { requireBuiltinRole, requireUser } from "@/lib/auth";
import { formatIn } from "@/lib/ds/tz";
import { connectionsService } from "@/modules/connections";
import { ConnectionCards } from "./connection-cards";

export const metadata: Metadata = { title: "Connections" };

const ZONE = "Asia/Karachi";

export default async function ConnectionsPage() {
  const user = await requireUser();
  requireBuiltinRole(user, ["ADMIN", "SUPER_ADMIN"]);
  const [cards, history] = await Promise.all([connectionsService.list(user), connectionsService.history(user)]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Connections</h1>
        <p className="text-muted-foreground text-sm">
          The systems this app reads from. Passwords are kept encrypted and are never shown again.
        </p>
      </div>
      <ConnectionCards
        cards={cards.map((c) => ({
          ...c,
          changedAt: c.changedAt && formatIn(new Date(c.changedAt), ZONE),
          test: c.test && { ...c.test, at: formatIn(new Date(c.test.at), ZONE) },
        }))}
      />
      {history.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Latest changes</h2>
          <ul className="divide-y rounded-xl border px-4 text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 py-2.5">
                <span className="font-medium">{h.name}</span>
                <span>{h.what}</span>
                <span className="text-muted-foreground ml-auto">
                  {h.by} · {formatIn(new Date(h.at), ZONE)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
