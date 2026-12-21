import type { Metadata } from "next";
import { NdChat } from "./nd-chat";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { ndService } from "@/modules/nd";

export const metadata: Metadata = { title: "ND chat" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function NdChatPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER", "GATE_STAFF"]);
  requirePagePermission(user, "/nd/chat");
  const db = dbFor(user);
  const sites = await ndService.sites(db, user);
  const asked = typeof sp.site === "string" ? sp.site : "";
  const site = sites.find((s) => s.code === asked)?.code ?? sites[0]?.code ?? "";
  const [messages, counts, company] = await Promise.all([
    site ? ndService.messages(db, user, site) : Promise.resolve([]),
    ndService.recentCounts(db, user),
    db.company.findFirst({ select: { timeZone: true } }),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">ND chat</h1>
        <p className="text-muted-foreground text-sm">
          Gate staff, the Core9 team and the bot. Send a vehicle number (for example &quot;GLTE-512 alerts&quot;) with the
          Bilty photo to start a test, and &quot;check again&quot; or &quot;dobara&quot; after a fix.
        </p>
      </div>
      <NdChat
        key={site}
        sites={sites}
        site={site}
        initial={messages}
        counts={counts}
        timeZone={company?.timeZone || "Asia/Karachi"}
        isGate={user.role === "GATE_STAFF"}
        isAdmin={user.role === "ADMIN"}
      />
    </div>
  );
}
