"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Loader2, RefreshCw, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

type JtLast = {
  added: number;
  duplicatesMarked: number;
  skippedOtherCompanies: Record<string, number>;
  notInFleet: string[];
  from: string | null;
  to: string | null;
  at: string;
  by: string;
};
type ZoLast = { added: number; updated: number; plates: string[]; at: string };
type HeLast = {
  at: string;
  vehiclesRead: number;
  changed: boolean;
  clients: { client: string; added: number; madeActive: number; devicesAdded: number; devicesTakenOut: number }[];
  clashes: string[];
  error?: string;
};

/** "Unilever: 2 new vehicles, 1 device changed" for each client the run changed; "No changes" otherwise. */
const heLine = (h: HeLast) => {
  const parts = h.clients
    .map((c) => {
      const bits = [
        c.added && `${c.added} new vehicle(s)`,
        c.madeActive && `${c.madeActive} back in service`,
        c.devicesAdded && `${c.devicesAdded} new device(s)`,
        c.devicesTakenOut && `${c.devicesTakenOut} device(s) replaced`,
      ].filter(Boolean);
      return bits.length ? `${c.client.toUpperCase()}: ${bits.join(", ")}` : "";
    })
    .filter(Boolean);
  return parts.length ? parts.join(" · ") : "No changes";
};

const when = (iso: string, tz: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: tz, dateStyle: "medium", timeStyle: "short" });

async function call(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message ?? "The request failed.");
  return j.data;
}

/** Admin › Job Tracker & Zoho (old portal admin.js jtCard, 10 Dec 2026 update). Super Admins only. */
export function IntegrationsAdmin({
  clientName,
  tz,
  jobTracker,
  zoho,
  hetu,
}: {
  clientName: string;
  tz: string;
  hetu: { on: boolean; accounts: { name: string; on: boolean }[]; last: HeLast | null; everyMinutes: number };
  jobTracker: { companies: string[]; last: JtLast | null; auto: boolean; everyMinutes: number };
  zoho: {
    on: boolean;
    last: ZoLast | null;
    everyMinutes: number;
    connection: {
      source: "server" | "portal" | null;
      orgName: string | null;
      clientIdEnd: string | null;
      connectedAt: string | null;
      connectedBy: string | null;
      pendingOrgs: { id: string; name: string }[] | null;
    };
  };
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"" | "jt" | "zoho" | "company" | "hetu">("");
  const l = jobTracker.last;
  const z = zoho.last;
  const h = hetu.last;

  const syncHetuNow = async () => {
    setBusy("hetu");
    try {
      const r = (await call("/api/v1/ds/admin/hetu", { method: "POST" })) as HeLast;
      if (r.error) toast.error(`Not everything was read: ${r.error}`);
      else toast.success(`Read ${r.vehiclesRead} vehicles from ADMS. ${heLine(r)}.`, { duration: 10_000 });
      router.refresh();
    } catch (err) {
      toast.error(`ADMS sync failed: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const upload = async (f: File) => {
    setBusy("jt");
    try {
      const fd = new FormData();
      fd.set("file", f);
      const r = (await call("/api/v1/ds/admin/jobtracker", { method: "POST", body: fd })) as JtLast;
      toast.success(
        r.added
          ? `Added ${r.added} new record(s) from ${r.from} to ${r.to}${r.duplicatesMarked ? `, ${r.duplicatesMarked} duplicate(s) marked` : ""}.${r.notInFleet.length ? ` Not in the fleet register: ${r.notInFleet.join(", ")}.` : ""}`
          : "No new records: everything in this file is already in the portal.",
        { duration: 10_000 },
      );
      router.refresh();
    } catch (err) {
      toast.error(`Import failed: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };
  const claim = async (company: string) => {
    setBusy("company");
    try {
      await call("/api/v1/ds/admin/jobtracker", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ company }),
      });
      toast.success(`"${company}" now belongs to ${clientName}. Upload the same file again to add its visits.`, { duration: 10_000 });
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy("");
    }
  };
  const skipped = Object.entries(l?.skippedOtherCompanies ?? {}).filter(([c]) => !jobTracker.companies.includes(c));
  const checkZoho = async () => {
    setBusy("zoho");
    try {
      const r = (await call("/api/v1/ds/admin/zoho", { method: "POST" })) as ZoLast;
      toast.success(
        r.added || r.updated
          ? `${r.added} new and ${r.updated} updated tampering report(s).`
          : "No new tampering tickets in Zoho.",
      );
      router.refresh();
    } catch (err) {
      toast.error(`Zoho check failed: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <div className="grid gap-1 py-1.5 text-sm sm:grid-cols-[180px_1fr]">
      <span className="text-muted-foreground">{k}</span>
      <span>{children}</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <section className="rounded-xl border p-4">
        <h3 className="font-semibold">ADMS (DriveSense) vehicle lists</h3>
        <p className="text-muted-foreground mt-1 mb-3 text-sm">
          The server reads the vehicle lists with read-only logins and brings each vehicle&apos;s device and status up to
          date, adding new installations. Vehicles removed or moved in the portal stay as they are. Nothing is ever
          written to ADMS.
        </p>
        <div className="divide-y">
          <Row k="Link">
            {hetu.on
              ? `On, every ${hetu.everyMinutes} minutes`
              : "Off. Set the read-only logins in the server settings (HETU_SQL_*)."}
          </Row>
          {hetu.accounts.map((a) => (
            <Row key={a.name} k={a.name}>
              {a.on ? "Connected in the server settings" : "No login set"}
            </Row>
          ))}
          <Row k="Last sync">
            {h
              ? h.error
                ? `${when(h.at, tz)} · ${h.vehiclesRead ? `${h.vehiclesRead} vehicles read · ${heLine(h)} · ` : ""}failed: ${h.error}`
                : `${when(h.at, tz)} · ${h.vehiclesRead} vehicles read · ${heLine(h)}`
              : "Not yet"}
          </Row>
          {h?.clashes?.length ? <Row k="Devices moved between clients">{h.clashes.join(" ")}</Row> : null}
        </div>
        {hetu.on && (
          <Button className="mt-3" variant="outline" disabled={!!busy} onClick={() => void syncHetuNow()}>
            {busy === "hetu" ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync ADMS now
          </Button>
        )}
      </section>

      <section className="rounded-xl border p-4">
        <h3 className="font-semibold">Job Tracker import</h3>
        <p className="text-muted-foreground mt-1 mb-3 text-sm">
          Upload the latest <b>vehicle_job_tracker_export</b> file from the Job Tracker. Only the companies
          that belong to {clientName} are taken; other companies are skipped. Visits already in the portal are never added twice, so you can upload the
          full export every time.
        </p>
        <div className="divide-y">
          <Row k={`Companies of ${clientName}`}>
            {jobTracker.companies.join(", ") || "None yet. Upload the file once, then choose the companies below."}
          </Row>
          <Row k="Last import">
            {l
              ? `${when(l.at, tz)} · ${l.added} new record(s)${l.from ? ` (${l.from} to ${l.to})` : ""}${l.duplicatesMarked ? ` · ${l.duplicatesMarked} duplicate(s) marked` : ""} · by ${l.by}`
              : "Not imported on this server yet"}
          </Row>
          <Row k="Automatic pull">
            {jobTracker.auto
              ? `On, every ${jobTracker.everyMinutes} minutes`
              : "Off. The server can pull it automatically once the Job Tracker has a download link (JOBTRACKER_EXPORT_URL)."}
          </Row>
          {l?.notInFleet?.length ? <Row k="Not in the fleet register">{l.notInFleet.join(", ")}</Row> : null}
          {skipped.length ? (
            <Row k="Skipped in the last file">
              <span className="mb-2 block">Press a company if its vehicles belong to {clientName}.</span>
              <span className="flex flex-wrap gap-2">
                {skipped.map(([c, n]) => (
                  <Button key={c} size="sm" variant="outline" disabled={!!busy} onClick={() => void claim(c)}>
                    {c} ({n.toLocaleString()} rows)
                  </Button>
                ))}
              </span>
            </Row>
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          hidden
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
        <Button className="mt-3" disabled={!!busy} onClick={() => input.current?.click()}>
          {busy === "jt" ? <Loader2 className="animate-spin" /> : <Upload />} Upload Job Tracker export (.xlsx)
        </Button>
      </section>

      <section className="rounded-xl border p-4">
        <h3 className="font-semibold">Zoho Desk tampering reports</h3>
        <p className="text-muted-foreground mt-1 mb-3 text-sm">
          The server reads new tampering tickets from Zoho Desk and adds them as tampering reports (date, vehicle,
          parts, status only). Ticket text and links stay in Zoho and are never shown in the portal.
        </p>
        <div className="divide-y">
          <Row k="Connection">
            {zoho.connection.source === "server"
              ? `Connected through the server settings, checks every ${zoho.everyMinutes} minutes`
              : zoho.connection.source === "portal"
                ? `Connected to ${zoho.connection.orgName} (Client ID …${zoho.connection.clientIdEnd}), checks every ${zoho.everyMinutes} minutes`
                : "Not connected"}
          </Row>
          {zoho.connection.source === "portal" && zoho.connection.connectedAt && (
            <Row k="Connected by">
              {zoho.connection.connectedBy} · {when(zoho.connection.connectedAt, tz)}
            </Row>
          )}
          <Row k="Last check">
            {z
              ? `${when(z.at, tz)} · ${z.added} new${z.updated ? `, ${z.updated} updated` : ""}${z.plates?.length ? ` (${z.plates.join(", ")})` : ""}`
              : "Not yet"}
          </Row>
        </div>
        {zoho.on && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" disabled={!!busy} onClick={() => void checkZoho()}>
              {busy === "zoho" ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check Zoho now
            </Button>
            {zoho.connection.source === "portal" && <DisconnectZoho />}
          </div>
        )}
        {!zoho.on && <ConnectZoho pendingOrgs={zoho.connection.pendingOrgs} />}
      </section>
    </div>
  );
}

const DCS = [
  ["com", "zoho.com (international)"],
  ["eu", "zoho.eu (Europe)"],
  ["in", "zoho.in (India)"],
  ["com.au", "zoho.com.au (Australia)"],
  ["jp", "zoho.jp (Japan)"],
  ["ca", "zohocloud.ca (Canada)"],
  ["sa", "zoho.sa (Saudi Arabia)"],
  ["com.cn", "zoho.com.cn (China)"],
] as const;

/**
 * Connect Zoho Desk from the portal: data centre, Client ID, Client Secret and a Self Client code (scope
 * Desk.tickets.READ,Desk.search.READ,Desk.basic.READ). The server exchanges the code and stores everything encrypted; nothing secret
 * comes back to the browser.
 */
function ConnectZoho({ pendingOrgs }: { pendingOrgs: { id: string; name: string }[] | null }) {
  const router = useRouter();
  const [v, setV] = useState({ dc: "com", clientId: "", clientSecret: "", code: "" });
  const [orgs, setOrgs] = useState(pendingOrgs);
  const [org, setOrg] = useState("");
  const [busy, setBusy] = useState(false);
  const post = async (body: unknown) => {
    setBusy(true);
    try {
      const r = (await call("/api/v1/ds/admin/zoho/connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })) as { connected: boolean; orgName?: string; orgs?: { id: string; name: string }[]; needOrgId?: boolean };
      if (r.connected) {
        setV({ dc: "com", clientId: "", clientSecret: "", code: "" });
        toast.success(`Zoho Desk connected (${r.orgName}). Press "Check Zoho now" to fetch tampering tickets.`);
        router.refresh();
      } else {
        setOrgs(r.orgs ?? []);
        toast.info(
          r.orgs?.length
            ? "This Zoho account has several Desk organizations: choose the client's one."
            : "Signed in to Zoho. Now enter the Zoho Desk Org ID to finish.",
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (orgs?.length)
    return (
      <div className="mt-3 space-y-2 rounded-lg border p-3">
        <p className="text-sm font-medium">Which Zoho Desk organization belongs to this client?</p>
        <select
          className="bg-background h-9 w-full rounded-md border px-2 text-sm"
          value={org}
          onChange={(e) => setOrg(e.target.value)}
          aria-label="Zoho Desk organization"
        >
          <option value="">Choose…</option>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.id})
            </option>
          ))}
        </select>
        <Button disabled={busy || !org} onClick={() => void post({ orgId: org })}>
          {busy && <Loader2 className="animate-spin" />} Connect this organization
        </Button>
      </div>
    );

  const field = "bg-background h-9 w-full rounded-md border px-2 text-sm";
  // Signed in, but the organization list could not be read (code without Desk.basic.READ): type the Org ID.
  if (orgs && !orgs.length)
    return (
      <form
        className="mt-3 space-y-2 rounded-lg border p-3"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void post({ orgId: org.trim() });
        }}
      >
        <p className="text-sm font-medium">Signed in to Zoho: one more step</p>
        <p className="text-muted-foreground text-xs">
          Enter the <b>Org ID</b> of the client&apos;s Zoho Desk: in Zoho Desk open <b>Setup › Developer Space › API</b>{" "}
          and copy the Org ID (a number). The portal checks it with a test search before saving. This step stays open
          for 30 minutes.
        </p>
        <label className="block space-y-1 text-sm">
          <span>Org ID</span>
          <input className={field} inputMode="numeric" value={org} onChange={(e) => setOrg(e.target.value)} />
        </label>
        <Button type="submit" disabled={busy || !/^\d{3,20}$/.test(org.trim())}>
          {busy && <Loader2 className="animate-spin" />} Connect
        </Button>
      </form>
    );
  return (
    <form
      className="mt-3 space-y-3 rounded-lg border p-3"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void post(v);
      }}
    >
      <p className="text-sm font-medium">Connect Zoho Desk</p>
      <p className="text-muted-foreground text-xs">
        In <b>api-console.zoho.com</b> open the <b>Self Client</b>, copy its Client ID and Client Secret, then under{" "}
        <b>Generate Code</b> enter the scope <code>Desk.tickets.READ,Desk.search.READ,Desk.basic.READ</code> and paste
        the code here within its time limit (it works once). Everything is stored encrypted on the server and never
        shown again.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span>Data centre (your Zoho Desk address)</span>
          <select className={field} value={v.dc} onChange={(e) => setV({ ...v, dc: e.target.value })}>
            {DCS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Client ID</span>
          <input className={field} value={v.clientId} onChange={(e) => setV({ ...v, clientId: e.target.value })} />
        </label>
        <label className="space-y-1 text-sm">
          <span>Client Secret</span>
          <input
            className={field}
            type="password"
            autoComplete="new-password"
            value={v.clientSecret}
            onChange={(e) => setV({ ...v, clientSecret: e.target.value })}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span>Code (from Generate Code)</span>
          <input
            className={field}
            type="password"
            autoComplete="off"
            value={v.code}
            onChange={(e) => setV({ ...v, code: e.target.value })}
          />
        </label>
      </div>
      <Button type="submit" disabled={busy || !v.clientId.trim() || !v.clientSecret.trim() || !v.code.trim()}>
        {busy && <Loader2 className="animate-spin" />} Connect
      </Button>
    </form>
  );
}

function DisconnectZoho() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      disabled={busy}
      onClick={async () => {
        if (!confirm("Disconnect Zoho Desk? Tampering reports already added stay in the portal.")) return;
        setBusy(true);
        try {
          await call("/api/v1/ds/admin/zoho/connect", { method: "DELETE" });
          toast.success("Zoho Desk disconnected.");
          router.refresh();
        } catch (err) {
          toast.error((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      Disconnect
    </Button>
  );
}
