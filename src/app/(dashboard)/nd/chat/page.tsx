import type { Metadata } from "next";
import { NdChat } from "./nd-chat";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { ndService } from "@/modules/nd";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Gate support" };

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
    // The chat fills the whole area under the top bar, edge to edge, so more messages fit (like WhatsApp Web).
    <div className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col md:-m-6">
      <h1 className="sr-only">Gate support</h1>
      <ScreenWidgets line />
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
