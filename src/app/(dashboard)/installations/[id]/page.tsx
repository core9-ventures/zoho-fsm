import type { Metadata } from "next";
import { isTopAdmin } from "@/lib/roles";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InstallationEditor } from "./installation-editor";
import { PutOnHoldButton } from "../put-on-hold-button";
import { PlaceLine } from "@/components/domain/place-line";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { formatDay } from "@/lib/format";
import type { Place } from "@/lib/geo";
import { may } from "@/lib/permissions";
import { formatIn } from "@/lib/tz";
import { companiesService } from "@/modules/companies";
import { deviceOptionsService } from "@/modules/device-options";
import { installationsService, type CustomerChoice, type InstallationDetail } from "@/modules/installations";
import { photoChangesService } from "@/modules/photo-changes";
import { DeleteRecordButton } from "@/components/delete-record-button";
import { deleteInstallationAction } from "@/modules/installations/installations.actions";
import { CompleteHeldButton } from "../complete-held-button";

export const metadata: Metadata = { title: "Installation" };

export default async function InstallationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/installations");
  const db = dbFor(user);
  // A role with only "View" can read the record but not change it.
  const canEdit = may(user, "installations:edit");
  const canDelete = user.role === "ADMIN" && may(user, "installations:delete");
  let i: InstallationDetail;
  let customers: CustomerChoice[];
  const { timeZone } = await companiesService.getSettings(db, user);
  try {
    [i, customers] = await Promise.all([
      installationsService.get(db, user, id),
      installationsService.customerOptions(db),
    ]);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const waitingChanges = await photoChangesService.waiting(db, { type: "INSTALLATION", id });
  const map =
    i.latitude != null && i.longitude != null
      ? `https://www.openstreetmap.org/?mlat=${i.latitude}&mlon=${i.longitude}#map=17/${i.latitude}/${i.longitude}`
      : null;

  const site = i.latitude != null && i.longitude != null ? { lat: i.latitude, lng: i.longitude } : null;
  const at = (pt: Place, label: string) => (
    <PlaceLine
      key={pt.at}
      label={label}
      place={pt}
      when={formatIn(new Date(pt.at), timeZone)}
      site={site}
      siteName="the install location"
    />
  );

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {i.vehicleNo || "(no vehicle no.)"}
            {i.status === "ON_HOLD" && (
              <span className="ml-3 rounded-md border border-amber-500/60 px-2 py-0.5 align-middle text-sm font-normal text-amber-600">
                On hold
              </span>
            )}
            {i.status === "IN_APPROVAL" && (
              <span className="ml-3 rounded-md border border-blue-500/60 px-2 py-0.5 align-middle text-sm font-normal text-blue-600 dark:text-blue-400">
                Waiting for approval
              </span>
            )}
          </h1>
          {i.status === "IN_APPROVAL" && (
            <p className="text-sm whitespace-pre-line text-blue-600 dark:text-blue-400">
              The technician completed it again. {i.holdBy} had asked: {i.holdReason}
            </p>
          )}
          {i.status === "ON_HOLD" && i.holdReason && (
            <p className="text-sm whitespace-pre-line text-amber-600">
              {i.holdBy
                ? `Put on hold by ${i.holdBy}${i.holdAt ? ` on ${new Date(i.holdAt).toLocaleString()}` : ""}: `
                : "On hold because: "}
              {i.holdReason}
            </p>
          )}
          <p className="text-muted-foreground text-sm">
            {i.customerName} · {formatDay(i.installDate)}
            {i.createdBy ? ` · recorded by ${i.createdBy}` : ""}
            {map && (
              <>
                {" · "}
                <a href={map} target="_blank" rel="noreferrer" className="text-primary underline">
                  View on map
                </a>
              </>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          {canEdit && i.status === "COMPLETED" && <PutOnHoldButton id={i.id} vehicleNo={i.vehicleNo} size="default" />}
          {canEdit && i.status === "ON_HOLD" && (!i.holdBy || isTopAdmin(user)) && <CompleteHeldButton id={i.id} vehicleNo={i.vehicleNo} size="default" />}
          {i.status === "IN_APPROVAL" && isTopAdmin(user) && (
            <>
              <CompleteHeldButton approve id={i.id} vehicleNo={i.vehicleNo} size="default" />
              <PutOnHoldButton back id={i.id} vehicleNo={i.vehicleNo} size="default" />
            </>
          )}
          {canDelete && (
            <DeleteRecordButton
              action={deleteInstallationAction.bind(null, i.id)}
              name={i.vehicleNo || "this record"}
              description="This removes the record for everyone. A device it installed goes back to stock, and the vehicle in Assets is updated."
              redirectTo="/installations"
              withLabel
            />
          )}
        </div>
      </div>
      {waitingChanges > 0 && (
        <p className="rounded-md border border-blue-500/60 px-3 py-2 text-sm">
          {waitingChanges === 1 ? "A picture change waits" : `${waitingChanges} picture changes wait`} for approval.{" "}
          <Link href="/installations/photo-changes" className="text-primary underline">
            Compare and decide
          </Link>
        </p>
      )}
      {i.fillHistory.map((h, n) => at(h, `Earlier fill-in ${n + 1}`))}
      {i.fill && at(i.fill, i.fillHistory.length > 0 ? "Latest fill-in" : "Filled in")}
      <InstallationEditor
        installation={i}
        customers={customers}
        deviceOptions={await deviceOptionsService.names(db, user)}
        canEdit={canEdit}
      />
    </div>
  );
}
