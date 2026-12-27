import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { OldData } from "./_components/old-data";
import { BulkImport } from "./_components/bulk-import";
import { BulkDeleteVehicles } from "@/components/ds/domain/delete-vehicles";
import { DriveSenseUpload } from "./_components/drivesense-upload";
import { RejectCorrection, RemoveStaffName, StaffNameForm } from "./_components/admin-controls";
import { BrandLogo, DefaultDesign, LayoutEditor } from "./_components/layout-editor";
import { DEFAULT_DESIGN, isDesign } from "@/lib/ds/design";
import { AddClient, ClientActive } from "./_components/client-admin";
import { clientsService } from "@/modules/ds/clients";
import { integrationStatus } from "@/modules/ds/integrations";
import { IntegrationsAdmin } from "./_components/integrations-admin";
import { RestoreButton } from "@/components/ds/domain/restore-button";
import { loadFleet } from "@/modules/ds/fleet";
import { LinkTabs, PageHeader, Panel, StatusBadge, urlWith } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { applyLayout, NAV } from "@/lib/ds/nav";
import { can, isPortalAdmin } from "@/lib/ds/permissions";
import { formatIn } from "@/lib/ds/tz";
import { DATASETS, getBrand, getLayout, staffNames } from "@/modules/ds/admin";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Admin" };

const PATH = "/ds/admin";

/** Admin (legacy admin.js:106-289): export center, corrections, layout, staff names, backup. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  if (!isPortalAdmin(user)) redirect("/ds/dashboard");
  const db = dbFor(user);
  const tab = sp(params, "tab") || "export";
  const tz = user.client.timeZone;
  const tabs = [
    { key: "export", label: "Export center" },
    { key: "import", label: "Bulk import" },
    { key: "old", label: "Old data" },
    { key: "corrections", label: "Corrections" },
    { key: "layout", label: "Layout" },
    { key: "staff", label: "Staff names" },
    { key: "brand", label: "Brand" },
    { key: "archived", label: "Archived" },
    ...(user.role === "SUPER_ADMIN" ? [{ key: "delete", label: "Delete" }] : []),
    ...(user.role === "SUPER_ADMIN" ? [{ key: "clients", label: "Clients" }] : []),
    ...(user.role === "SUPER_ADMIN" ? [{ key: "integrations", label: "Job Tracker & Zoho" }] : []),
    ...(user.role === "SUPER_ADMIN" ? [{ key: "backup", label: "Backup" }] : []),
  ];

  let body: React.ReactNode = null;
  if (tab === "export") {
    body = can(user, "export") ? (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(DATASETS).map(([k, l]) => (
          <Card key={k} className="py-4">
            <CardContent className="flex items-center justify-between gap-2 px-4">
              <span className="font-medium">{l}</span>
              <span className="flex gap-1">
                <Button size="sm" variant="outline" asChild>
                  <a href={`/api/v1/ds/exports/${k}?format=xlsx`}>Excel</a>
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={`/api/v1/ds/exports/${k}?format=csv`}>CSV</a>
                </Button>
              </span>
            </CardContent>
          </Card>
        ))}
      </div>
    ) : (
      <p className="text-muted-foreground text-sm">Your account cannot export data.</p>
    );
  } else if (tab === "import") {
    body = (
      <div className="space-y-4">
        {user.role === "SUPER_ADMIN" && (
          <Panel title="DriveSense files (all clients)">
            <DriveSenseUpload />
          </Panel>
        )}
        <Panel title="Bulk import from a spreadsheet">
          <BulkImport />
        </Panel>
      </div>
    );
  } else if (tab === "old") {
    body = <OldData user={user} gap={sp(params, "gap")} />;
  } else if (tab === "corrections") {
    const rows = await db.correction.findMany({ orderBy: { at: "desc" } });
    body = rows.length ? (
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                {["Requested", "Vehicle", "Record", "Reason", "By", "Status", ""].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="text-xs">{formatIn(c.at, tz)}</TableCell>
                  <TableCell className="font-mono">{c.plate}</TableCell>
                  <TableCell>
                    <Link href={`/ds/records/${encodeURIComponent(c.recordCode)}/edit`} className="hover:underline">
                      {c.type}
                    </Link>
                  </TableCell>
                  <TableCell className="max-w-72 whitespace-normal">{c.reason}</TableCell>
                  <TableCell>{c.byName}</TableCell>
                  <TableCell>
                    <StatusBadge
                      status={
                        c.status === "Approved" || c.status === "Closed"
                          ? "Closed"
                          : c.status === "Open"
                            ? "Open"
                            : c.status
                      }
                    />
                  </TableCell>
                  <TableCell>{c.status === "Open" && <RejectCorrection id={c.id} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    ) : (
      <p className="text-muted-foreground rounded-lg border p-6 text-sm">
        No correction requests. To approve one, open the record and unlock it for correction.
      </p>
    );
  } else if (tab === "layout") {
    const layout = await getLayout(db);
    const pages = NAV.map((n) => ({ key: n.key, label: n.label }));
    body = (
      <Panel title="Menu">
        <LayoutEditor
          pages={pages}
          order={applyLayout(NAV, layout).map((n) => n.key)}
          names={Object.fromEntries(
            NAV.flatMap((n) => (typeof layout[n.key] === "string" ? [[n.key, layout[n.key] as string]] : [])),
          )}
          hidden={layout._hidden ?? []}
          embeds={layout._embeds ?? []}
        />
      </Panel>
    );
  } else if (tab === "delete" && user.role === "SUPER_ADMIN") {
    body = (
      <Panel title="Delete vehicles">
        <BulkDeleteVehicles clientName={user.client.name} />
      </Panel>
    );
  } else if (tab === "integrations" && user.role === "SUPER_ADMIN") {
    const st = await integrationStatus(db, user.client.key);
    body = <IntegrationsAdmin clientName={user.client.name} tz={tz} jobTracker={st.jobTracker} zoho={st.zoho} hetu={st.hetu} />;
  } else if (tab === "clients" && user.role === "SUPER_ADMIN") {
    const clients = await clientsService.list(user);
    body = (
      <div className="space-y-4">
        <Panel title="Clients">
          <Table>
            <TableHeader>
              <TableRow>
                {["Id", "Name", "Time zone", "Currency", "Status", ""].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-mono">{c.key}</TableCell>
                  <TableCell>{c.name}</TableCell>
                  <TableCell>{c.timeZone}</TableCell>
                  <TableCell>{c.currency}</TableCell>
                  <TableCell>
                    <StatusBadge status={c.isActive ? "Active" : "Closed"} />
                  </TableCell>
                  <TableCell>
                    <ClientActive id={c.id} isActive={c.isActive} current={c.id === user.client.id} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
        <Panel title="Add a client">
          <p className="text-muted-foreground mb-3 text-sm">
            A new client starts empty: its fleet, records and invoices are kept apart from every other client. Give
            people access on the Users page (tick the client), then switch to it from the client menu at the top.
          </p>
          <AddClient />
        </Panel>
      </div>
    );
  } else if (tab === "archived") {
    const fleet = await loadFleet(user);
    const vs = fleet.archivedVehicles.filter(
      (v) => !fleet.scope.length || fleet.scope.includes(v.transporter || "(none)"),
    );
    const rs = fleet.records.filter((r) => r.archived && fleet.vOk(r.vid));
    body = (
      <div className="space-y-4">
        <Panel title={`Removed vehicles · ${vs.length}`}>
          {vs.length ? (
            <ul className="divide-y">
              {vs.map((v) => (
                <li key={v.id} className="flex items-center gap-3 py-2 text-sm">
                  <Link href={`/ds/fleet/${encodeURIComponent(v.id)}`} className="font-mono font-medium hover:underline">
                    {v.plate}
                  </Link>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate">
                    {v.transporter || "—"} · {String(v.archivedReason ?? "")}
                  </span>
                  <RestoreButton kind="vehicle" code={v.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">No removed vehicles.</p>
          )}
        </Panel>
        <Panel title={`Archived records · ${rs.length}`}>
          {rs.length ? (
            <ul className="divide-y">
              {rs.slice(0, 500).map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2 text-sm">
                  <Link href={`/ds/records/${encodeURIComponent(r.id)}`} className="font-mono font-medium hover:underline">
                    {r.plate}
                  </Link>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate">
                    {r.type} · {r.date} · {String(fleet.recordExtra.get(r.id)?.archivedReason ?? "")}
                  </span>
                  <RestoreButton kind="record" code={r.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">No archived records.</p>
          )}
        </Panel>
      </div>
    );
  } else if (tab === "brand") {
    const brand = await getBrand(db);
    body = (
      <Panel title="Logo">
        <BrandLogo hasLogo={!!brand.logoKey} version={String(brand.updatedAt ?? 0)} />
      </Panel>
    );
    const designRow = await db.customerSetting.findFirst({ where: { key: "design" } });
    const dflt = (designRow?.value as { default?: unknown } | null)?.default;
    body = (
      <div className="space-y-4">
        {body}
        <Panel title="Default design">
          <DefaultDesign value={isDesign(dflt) ? dflt : DEFAULT_DESIGN} />
        </Panel>
      </div>
    );
  } else if (tab === "staff") {
    const names = await staffNames.list(user);
    body = (
      <Panel title="Technician names">
        <p className="text-muted-foreground mb-3 text-sm">
          Records written with the first spelling show the correct name everywhere.
        </p>
        <StaffNameForm />
        <ul className="mt-4 divide-y">
          {names.map((n) => (
            <li key={n.id} className="flex items-center gap-2 py-1.5 text-sm">
              <span className="text-muted-foreground w-56 truncate">{n.key}</span>→
              <span className="font-medium">{n.name}</span>
              <span className="ml-auto">
                <RemoveStaffName k={n.key} />
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    );
  } else if (tab === "backup" && user.role === "SUPER_ADMIN") {
    body = (
      <Panel title="Backup">
        <p className="text-muted-foreground mb-3 text-sm">
          A full copy of everything made in this portal for {user.client.name} (vehicles, devices, records, moves,
          invoices, delivery notes, settings and every stored file), in the same format the old portal used. Keep it
          somewhere safe; it contains client data.
        </p>
        <Button asChild>
          {}
          <a href="/api/v1/ds/admin/backup" download>
            Download full backup
          </a>
        </Button>
      </Panel>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Administration" title="Admin" />

      <ScreenWidgets />
      <LinkTabs tabs={tabs} current={tab} hrefFor={(k) => urlWith(PATH, { tab: k === "export" ? "" : k })} />
      {body}
    </div>
  );
}
