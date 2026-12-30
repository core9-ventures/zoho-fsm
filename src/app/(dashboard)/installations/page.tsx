import type { Metadata } from "next";
import { isTopAdmin } from "@/lib/roles";
import Link from "next/link";
import { ClickableRow } from "./clickable-row";
import { PutOnHoldButton } from "./put-on-hold-button";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlCombobox } from "@/components/data-table/url-combobox";
import { UrlSelect } from "@/components/data-table/url-select";
import { ExportButton } from "@/components/domain/excel-import";
import { Badge } from "@/components/ui/badge";
import { explain } from "@/lib/explain";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { soFar } from "@/lib/pagination";
import { formatDay } from "@/lib/format";
import { may } from "@/lib/permissions";
import {
  INSTALLATION_KINDS,
  KIND_LABEL,
  STATUS_LABEL,
  installationListQuerySchema,
  installationsService,
  kindOf,
} from "@/modules/installations";
import { DateRangeFilter } from "@/components/data-table/date-range-filter";
import { DeleteRecordButton } from "@/components/delete-record-button";
import { deleteInstallationAction } from "@/modules/installations/installations.actions";
import { CompleteHeldButton } from "./complete-held-button";
import { deviceOptionsService } from "@/modules/device-options";
import { SourceTabs } from "./source-tabs";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Installations" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function InstallationsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/installations");
  const db = dbFor(user);
  // A role with only "View" sees the records without the buttons that change them.
  const canEdit = may(user, "installations:edit");
  const canDelete = user.role === "ADMIN" && may(user, "installations:delete");
  // One tab per record type: new installations (the default), uninstallations, tamperings and removals.
  const kind = kindOf(Array.isArray(sp.kind) ? sp.kind[0] : sp.kind);
  // The On hold and Waiting for approval lists hold every type, unless a type is picked too.
  const everyKind = !sp.kind && (sp.status === "ON_HOLD" || sp.status === "IN_APPROVAL");
  const q = soFar(installationListQuerySchema.parse({ ...sp, kind: everyKind ? undefined : kind }));
  const [result, customers, counts, options, ds] = await Promise.all([
    installationsService.list(db, user, q),
    installationsService.customerOptions(db),
    installationsService.summary(db, user, q),
    deviceOptionsService.listAll(db, user),
    // The "DriveSense clients" tab shows only for people with DriveSense access.
    getDsUser().catch(() => null),
  ]);
  // The office's City list (cities turned off too, since older records may use them), A to Z.
  const cities = [...new Set(options.cities.map((c) => c.name))].sort((a, b) => a.localeCompare(b));
  // A card keeps the filters that are set and changes only what it is about.
  const linkWith = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(sp)) {
      const v = Array.isArray(value) ? value[0] : value;
      if (v && key !== "page") next.set(key, v);
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const s = next.toString();
    return s ? `/installations?${s}` : "/installations";
  };
  const tabKind = (k: string) => (k === "INSTALLATION" ? undefined : k);
  const cards: { label: string; value: number; href: string; active: boolean; tone?: string }[] = [
    { label: "All records", value: counts.total, href: linkWith({ kind: undefined, status: undefined }), active: false },
    ...INSTALLATION_KINDS.map((k) => ({
      label: KIND_LABEL[k],
      value: counts.kinds[k],
      href: linkWith({ kind: tabKind(k) }),
      active: k === kind && !everyKind,
    })),
    {
      label: STATUS_LABEL.IN_APPROVAL,
      value: counts.inApproval,
      href: linkWith({ kind: undefined, status: "IN_APPROVAL" }),
      active: q.status === "IN_APPROVAL",
      tone: counts.inApproval > 0 ? "text-blue-600 dark:text-blue-400" : undefined,
    },
    {
      label: "On hold",
      value: counts.onHold,
      href: linkWith({ kind: undefined, status: "ON_HOLD" }),
      active: q.status === "ON_HOLD",
      tone: counts.onHold > 0 ? "text-amber-600" : undefined,
    },
    {
      label: "This month",
      value: counts.thisMonth,
      href: linkWith({ from: counts.monthStart, to: undefined }),
      active: q.from === counts.monthStart && !q.to,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Installations</h1>
          <p className="text-muted-foreground text-sm">
            Devices technicians installed, removed or found tampered on vehicles.
          </p>
        </div>
        <ExportButton exportUrl="/api/v1/installations/export" extra={everyKind ? {} : { kind }} />
      </div>

      {ds && <SourceTabs current="fsm" />}

      <BotPanel bot="installations" />
      <div className="num-strip" aria-label="Counts">
        {cards.map((c) => (
          <Link
            key={c.label}
            href={c.href}
            className={`bg-card hover:border-primary/60 rounded-lg border px-3 py-2 transition-colors ${
              c.active ? "border-primary ring-primary/30 ring-1" : ""
            }`}
          >
            <p className="text-muted-foreground truncate text-xs">{c.label}</p>
            <p className={`text-xl font-semibold tabular-nums ${c.tone ?? ""}`}>{c.value.toLocaleString()}</p>
          </Link>
        ))}
      </div>
      <ScreenWidgets counters={false} />

      <nav aria-label="Record type" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b">
        {INSTALLATION_KINDS.map((k) => (
          <Link
            key={k}
            href={k === "INSTALLATION" ? "/installations" : `/installations?kind=${k}`}
            aria-current={k === kind && !everyKind ? "page" : undefined}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              k === kind && !everyKind
                ? "border-primary text-foreground"
                : "text-muted-foreground hover:text-foreground border-transparent"
            }`}
          >
            {KIND_LABEL[k]}
          </Link>
        ))}
      </nav>

      <div className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchInput placeholder="Search vehicle, device ID, location, company" />
          <DateRangeFilter label="Installation" captions />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <UrlSelect
            param="customerId"
            label="Company"
            allLabel="Any company"
            options={customers.map((c) => ({ value: c.id, label: c.name }))}
          />
          <UrlCombobox param="city" label="City" allLabel="Any city" options={cities.map((c) => ({ value: c, label: c }))} />
          <UrlSelect
            param="status"
            label="Status"
            allLabel="Any status"
            options={[
              { value: "COMPLETED", label: "Completed" },
              { value: "ON_HOLD", label: "On hold" },
              { value: "IN_APPROVAL", label: STATUS_LABEL.IN_APPROVAL },
            ]}
          />
        </div>
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vehicle</TableHead>
              <TableHead>Company</TableHead>
              <TableHead className="hidden md:table-cell">Device</TableHead>
              <TableHead className="hidden lg:table-cell">Location</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="hidden md:table-cell">Technician</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Photos</TableHead>
              <TableHead className="w-px" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-muted-foreground py-10 text-center">
                  {q.status === "IN_APPROVAL"
                    ? "Nothing is waiting for approval."
                    : q.status === "ON_HOLD"
                      ? "Nothing is on hold."
                      : `No ${KIND_LABEL[kind].toLowerCase()} records yet.`}
                </TableCell>
              </TableRow>
            )}
            {result.items.map((i) => (
              <ClickableRow key={i.id} href={`/installations/${i.id}`}>
                <TableCell>
                  <Link href={`/installations/${i.id}`} className="font-medium hover:underline">
                    {i.vehicleNo || "(no vehicle no.)"}
                  </Link>
                  {everyKind && <p className="text-muted-foreground text-xs">{KIND_LABEL[i.kind]}</p>}
                </TableCell>
                <TableCell className="text-sm">{i.customerName}</TableCell>
                <TableCell className="hidden text-sm md:table-cell">
                  {[i.deviceType, i.deviceBrand].filter(Boolean).join(" · ")}
                  <p className="text-muted-foreground font-mono text-xs">{i.deviceId}</p>
                </TableCell>
                <TableCell className="text-muted-foreground hidden max-w-56 truncate text-sm lg:table-cell">
                  {i.location}
                </TableCell>
                <TableCell className="text-sm">{formatDay(i.installDate)}</TableCell>
                <TableCell className="text-muted-foreground hidden text-sm md:table-cell">
                  {i.createdBy ?? "—"}
                </TableCell>
                <TableCell>
                  {i.status === "ON_HOLD" ? (
                    <div>
                      <Badge variant="outline" className="border-amber-500/60 text-amber-600" {...explain("installation", "ON_HOLD")}>
                        On hold
                      </Badge>
                      {i.holdBy && <p className="text-muted-foreground mt-1 text-xs">by {i.holdBy}</p>}
                    </div>
                  ) : i.status === "IN_APPROVAL" ? (
                    <div className="max-w-56 whitespace-normal">
                      <Badge variant="outline" className="border-blue-500/60 text-blue-600 dark:text-blue-400" {...explain("installation", "IN_APPROVAL")}>
                        {STATUS_LABEL.IN_APPROVAL}
                      </Badge>
                      {i.holdReason && <p className="text-muted-foreground mt-1 text-xs whitespace-pre-line">Asked: {i.holdReason}</p>}
                    </div>
                  ) : (
                    <Badge variant="secondary" {...explain("installation", "COMPLETED")}>Completed</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {i.fileCount === 0 ? (
                    <span className="text-muted-foreground text-xs">None</span>
                  ) : (
                    <Link href={`/installations/${i.id}`} className="flex items-center gap-1">
                      {i.thumbs.map((t) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={t}
                          src={`/api/v1/attachments/${t}?inline=1&thumb=1`}
                          alt=""
                          className="size-10 rounded border object-cover"
                        />
                      ))}
                      {i.fileCount > i.thumbs.length && (
                        <span className="text-muted-foreground text-xs">+{i.fileCount - i.thumbs.length}</span>
                      )}
                    </Link>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    {canEdit && i.status === "COMPLETED" && <PutOnHoldButton id={i.id} vehicleNo={i.vehicleNo} />}
                    {canEdit && i.status === "ON_HOLD" && (!i.holdBy || isTopAdmin(user)) && <CompleteHeldButton id={i.id} vehicleNo={i.vehicleNo} />}
                    {i.status === "IN_APPROVAL" && isTopAdmin(user) && (
                      <>
                        <CompleteHeldButton approve id={i.id} vehicleNo={i.vehicleNo} />
                        <PutOnHoldButton back id={i.id} vehicleNo={i.vehicleNo} />
                      </>
                    )}
                    {canDelete && (
                      <DeleteRecordButton
                        action={deleteInstallationAction.bind(null, i.id)}
                        name={i.vehicleNo || "this record"}
                        description="This removes the record for everyone. A device it installed goes back to stock, and the vehicle in Assets is updated."
                      />
                    )}
                  </div>
                </TableCell>
              </ClickableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Pagination
        page={q.page}
        pageSize={q.pageSize}
        totalCount={result.totalCount}
        basePath="/installations"
        searchParams={sp}
      />
    </div>
  );
}
