"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { SlotListCard, type EvidenceApi } from "@/components/domain/evidence-section";
import { Field, NativeSelect } from "@/components/forms/field";
import { LocationField } from "@/components/forms/location-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { deleteInstallationFileAction, updateInstallationAction } from "@/modules/installations/installations.actions";
import { DEFAULT_CITIES, type DeviceOptionNames } from "@/modules/device-options/device-options.schema";
import {
  INSTALLATION_KINDS,
  KIND_LABEL,
  kindOf,
  type InstallationKind,
  INSTALLATION_CHECKLIST as CHECKLIST,
  INSTALLATION_VIDEO_SECONDS,
  installationParts,
  type CustomerChoice,
  type InstallationDetail,
} from "@/modules/installations/installations.schema";

type Errors = Record<string, string>;

/** View only: the fields cannot be changed but stay as readable as normal text. */
const VIEW_ONLY =
  "[&_button]:hidden [&_:disabled]:cursor-default! [&_:disabled]:border-transparent! [&_:disabled]:opacity-100!";

/**
 * Every detail of an installation, with the photo area (add, replace, remove). Someone whose role only has "View"
 * sees the same details and photos, but nothing can be changed.
 */
export function InstallationEditor({
  installation: i,
  customers,
  deviceOptions,
  canEdit,
  canDelete,
}: {
  installation: InstallationDetail;
  customers: CustomerChoice[];
  /** The Device model and Device type lists the office keeps. */
  deviceOptions: DeviceOptionNames;
  /** The role may edit installations (the server checks this again on every change). */
  canEdit: boolean;
  /** May take photos off the record (the Super Admin and the people they allow). */
  canDelete: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [customerId, setCustomerId] = useState(i.customerId ?? "");
  const [vehicleNo, setVehicleNo] = useState(i.vehicleNo);
  const [deviceId, setDeviceId] = useState(i.deviceId);
  const [simNo, setSimNo] = useState(i.simNo ?? "");
  const [imei, setImei] = useState(i.imei ?? "");
  const [installDate, setInstallDate] = useState(i.installDate);
  const [city, setCity] = useState(i.city ?? "");
  const [location, setLocation] = useState(i.location);
  const [latitude, setLatitude] = useState(i.latitude == null ? "" : String(i.latitude));
  const [longitude, setLongitude] = useState(i.longitude == null ? "" : String(i.longitude));
  const [deviceType, setDeviceType] = useState(i.deviceType);
  const [deviceBrand, setDeviceBrand] = useState(i.deviceBrand);
  const [kind, setKind] = useState<InstallationKind>(kindOf(i.kind));
  const [checked, setChecked] = useState<string[]>(i.checklist);
  const [notes, setNotes] = useState(i.notes ?? "");
  const [clientApprovedBy, setClientApprovedBy] = useState(i.clientApprovedBy ?? "");
  const [errors, setErrors] = useState<Errors>({});

  const [showChecklist, setShowChecklist] = useState(false);
  const pin =
    latitude.trim() !== "" &&
    longitude.trim() !== "" &&
    !Number.isNaN(Number(latitude)) &&
    !Number.isNaN(Number(longitude))
      ? { lat: Number(latitude), lng: Number(longitude) }
      : null;
  const allChecked = checked.length === CHECKLIST.length;

  const api: EvidenceApi = useMemo(
    () => ({
      uploadUrl: `/api/v1/installations/${i.id}/files`,
      deleteFile: (attachmentId) => deleteInstallationFileAction(i.id, attachmentId),
      setTempSensor: async () => ({ ok: true, data: undefined }),
      addIssue: async () => ({ ok: false, error: "Issues are not part of an installation." }),
      updateIssue: async () => ({ ok: false, error: "Issues are not part of an installation." }),
      deleteIssue: async () => ({ ok: false, error: "Issues are not part of an installation." }),
    }),
    [i.id],
  );

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    start(async () => {
      const res = await updateInstallationAction(i.id, {
        customerId,
        vehicleNo,
        deviceId,
        simNo,
        imei,
        installDate,
        location,
        latitude,
        longitude,
        deviceType,
        deviceBrand,
        kind,
        hasTempSensor: i.hasTempSensor,
        checklist: checked as (typeof CHECKLIST)[number][],
        notes,
        clientApprovedBy,
        city,
      });
      if (!res.ok) {
        const next: Errors = {};
        for (const [k, msgs] of Object.entries(res.fieldErrors ?? {})) if (msgs[0]) next[k] = msgs[0];
        setErrors(next);
        toast.error(res.error);
        return;
      }
      setErrors({});
      toast.success("Installation saved.");
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Details{!canEdit && <span className="text-muted-foreground text-sm font-normal"> (view only)</span>}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <fieldset disabled={!canEdit} className={`grid min-w-0 gap-4 sm:grid-cols-2 ${canEdit ? "" : VIEW_ONLY}`}>
            <Field label="Type" htmlFor="kind">
              <NativeSelect id="kind" value={kind} onChange={(e) => setKind(kindOf(e.target.value))}>
                {INSTALLATION_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Vehicle No." htmlFor="vehicleNo" error={errors.vehicleNo}>
              <Input id="vehicleNo" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
            </Field>
            <Field label="Device ID" htmlFor="deviceId" error={errors.deviceId}>
              <Input id="deviceId" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
            </Field>
            <Field label="Company Name" htmlFor="company" error={errors.customerId}>
              <NativeSelect id="company" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Choose a company…</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Date" htmlFor="date" error={errors.installDate}>
              <Input id="date" type="date" value={installDate} onChange={(e) => setInstallDate(e.target.value)} />
            </Field>
            <Field label="City" htmlFor="city" error={errors.city}>
              <NativeSelect id="city" value={city} onChange={(e) => setCity(e.target.value)}>
                <option value="">No city</option>
                {withCurrent(deviceOptions.cities?.length ? deviceOptions.cities : DEFAULT_CITIES, city).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <LocationField
              value={location}
              onChange={setLocation}
              pin={pin}
              onPin={(p) => {
                setLatitude(p ? p.lat.toFixed(6) : "");
                setLongitude(p ? p.lng.toFixed(6) : "");
              }}
              sites={canEdit ? (customers.find((c) => c.id === customerId)?.sites ?? []) : undefined}
              sitesEmpty="This company has no saved sites"
              error={errors.location}
              className="sm:col-span-2"
            />
            <Field label="Latitude" htmlFor="lat" error={errors.latitude}>
              <Input id="lat" inputMode="decimal" value={latitude} onChange={(e) => setLatitude(e.target.value)} />
            </Field>
            <Field label="Longitude" htmlFor="lng" error={errors.longitude}>
              <Input id="lng" inputMode="decimal" value={longitude} onChange={(e) => setLongitude(e.target.value)} />
            </Field>
            <Field label="Device model" htmlFor="deviceType" error={errors.deviceType}>
              <NativeSelect id="deviceType" value={deviceType} onChange={(e) => setDeviceType(e.target.value)}>
                {withCurrent(deviceOptions.models, deviceType).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Device type" htmlFor="deviceBrand">
              <NativeSelect id="deviceBrand" value={deviceBrand} onChange={(e) => setDeviceBrand(e.target.value)}>
                {withCurrent(deviceOptions.types, deviceBrand).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="SIM No." htmlFor="simNo" error={errors.simNo}>
              <Input id="simNo" value={simNo} onChange={(e) => setSimNo(e.target.value)} />
            </Field>
            <Field label="IMEI" htmlFor="imei" error={errors.imei}>
              <Input
                id="imei"
                inputMode="numeric"
                maxLength={15}
                value={imei}
                onChange={(e) => setImei(e.target.value.replace(/\D/g, ""))}
              />
            </Field>
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowChecklist((v) => !v)}
            aria-expanded={showChecklist}
            className="flex items-center gap-2 text-left"
          >
            <ChevronDown className={`size-4 transition-transform ${showChecklist ? "" : "-rotate-90"}`} />
            <CardTitle className="text-base">
              Service checklist{" "}
              <span className="text-muted-foreground text-sm font-normal">
                ({checked.length}/{CHECKLIST.length})
              </span>
            </CardTitle>
          </button>
          {canEdit && showChecklist && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setChecked(allChecked ? [] : [...CHECKLIST])}
            >
              {allChecked ? "Clear all" : "Select all"}
            </Button>
          )}
        </CardHeader>
        {showChecklist && (
          <CardContent className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {CHECKLIST.map((item, n) => (
              <label
                key={item}
                htmlFor={`check-${n}`}
                className={`flex items-start gap-2 text-sm ${canEdit ? "cursor-pointer" : ""}`}
              >
                <Checkbox
                  id={`check-${n}`}
                  checked={checked.includes(item)}
                  disabled={!canEdit}
                  onCheckedChange={(v) =>
                    setChecked((list) => (v === true ? [...list, item] : list.filter((x) => x !== item)))
                  }
                  className="mt-0.5"
                />
                <span>{item}</span>
              </label>
            ))}
          </CardContent>
        )}
      </Card>

      <SlotListCard
        files={i.files}
        parts={installationParts(kind, i.hideConnectionPhoto)}
        video={{ label: "Device", maxSeconds: INSTALLATION_VIDEO_SECONDS }}
        api={api}
        closed={!canEdit}
        meId=""
        canDeleteAny={canDelete}
        otherPhotos={i.photos.map((p) => ({ id: p.id, fileName: p.fileName, authorId: p.authorId, slot: p.slot }))}
        title="Installation photos"
      />

      <fieldset disabled={!canEdit} className={`min-w-0 space-y-4 ${canEdit ? "" : VIEW_ONLY}`}>
        <Field label="Client approved by" htmlFor="clientApprovedBy" error={errors.clientApprovedBy}>
          <Input
            id="clientApprovedBy"
            placeholder="Name of the client's person (POC)"
            maxLength={100}
            value={clientApprovedBy}
            onChange={(e) => setClientApprovedBy(e.target.value)}
          />
        </Field>

        <Field label="Notes" htmlFor="notes" error={errors.notes}>
          <Textarea id="notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </fieldset>

      {canEdit && (
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
      )}
    </form>
  );
}

/** The list with the record's current value added when the office has since turned it off or renamed it. */
const withCurrent = (list: string[], current: string) =>
  current && !list.includes(current) ? [...list, current] : list;
