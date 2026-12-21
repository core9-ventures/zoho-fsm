import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Eraser, Loader2, LocateFixed, PauseCircle, X } from "lucide-react";
import { useDeviceAutofill, type DeviceAutofill } from "@/lib/use-device-autofill";
import { useVehicleAutofill, type VehicleAutofill } from "@/lib/use-vehicle-autofill";
import { useBlocker, useNavigate } from "react-router-dom";
import {
  ApiError,
  fieldInstallations,
  type CustomerChoice,
  type HoldInstallationInput,
  type InstallationBase,
  type InstallationDetail,
  type InstallationInput,
} from "../api";
import type { InstallationKind } from "@/modules/installations/installations.schema";
import { PhotoGrid, type PhotoItem } from "../components/PhotoGrid";
import { GEO_MESSAGE, readPosition, type Fix } from "../lib/geo";
import { todayLocal } from "../lib/format";
import { DEFAULT_DEVICE_OPTIONS, type DeviceOptionNames } from "@/modules/device-options/device-options.schema";
import {
  DEFAULT_DEVICE_BRAND,
  INSTALLATION_KINDS,
  KIND_LABEL,
  alreadyUninstalledMessage,
  kindOf,
  takesDeviceOff,
  INSTALLATION_CHECKLIST as CHECKLIST,
  installationParts,
  CLIENT_APPROVAL_REQUIRED,
  CITY_REQUIRED,
  REMOVAL_DEFAULTS,
  INSTALLATION_VIDEO_SECONDS,
  isOtherSlot,
  createInstallationSchema,
} from "@/modules/installations/installations.schema";
import { findLocalClash } from "../local/clash";
import { willQueue } from "../local/outbox";
import { Button, Field, Modal, inputClass } from "../ui/kit";
import { useToast } from "../ui/toast";

type FieldKey =
  | "vehicleNo"
  | "deviceId"
  | "company"
  | "date"
  | "city"
  | "location"
  | "deviceType"
  | "simNo"
  | "imei"
  | "notes"
  | "clientApprovedBy";
type Errors = Partial<Record<FieldKey, string>>;

/** Where the server's (and the shared schema's) field names show up on this form. */
const FIELD_OF: Record<string, FieldKey> = {
  vehicleNo: "vehicleNo",
  deviceId: "deviceId",
  customerId: "company",
  installDate: "date",
  city: "city",
  location: "location",
  latitude: "location",
  longitude: "location",
  deviceType: "deviceType",
  simNo: "simNo",
  imei: "imei",
  notes: "notes",
  clientApprovedBy: "clientApprovedBy",
};

const OTHER_PHOTO_LIMIT = 15;

type Pin = { lat: number; lng: number } | null;

/**
 * The new installation form, and (with `held`) the form of a record that was put on hold.
 * Add Record completes it, Put on hold saves it with a reason, and leaving with unsaved work asks first.
 */
export function InstallationForm({ customers, held }: { customers: CustomerChoice[]; held?: InstallationDetail }) {
  const navigate = useNavigate();
  const toast = useToast();

  const [vehicleNo, setVehicleNo] = useState(held?.vehicleNo ?? "");
  const [deviceId, setDeviceId] = useState(held?.deviceId ?? "");
  const [company, setCompany] = useState(held?.customerId ?? "");
  const [date, setDate] = useState(held?.installDate ?? todayLocal());
  const [city, setCity] = useState(held?.city ?? "");
  const [location, setLocation] = useState(held?.location ?? "");
  const [pin, setPin] = useState<Pin>(
    held?.latitude != null && held?.longitude != null ? { lat: held.latitude, lng: held.longitude } : null,
  );
  const [deviceType, setDeviceType] = useState(held?.deviceType ?? "");
  const [deviceBrand, setDeviceBrand] = useState(held?.deviceBrand ?? DEFAULT_DEVICE_BRAND);
  // The Device model and Device type lists the office keeps (the last saved ones when there is no signal).
  const [options, setOptions] = useState<DeviceOptionNames>(DEFAULT_DEVICE_OPTIONS);
  useEffect(() => {
    let on = true;
    void fieldInstallations.deviceOptions().then((o) => on && setOptions(o));
    return () => {
      on = false;
    };
  }, []);
  const [kind, setKind] = useState<InstallationKind>(kindOf(held?.kind));
  /** The photo parts for this record type (a removal has fewer boxes). */
  const parts = installationParts(kind);
  const [simNo, setSimNo] = useState(held?.simNo ?? "");
  const [imei, setImei] = useState(held?.imei ?? "");
  const [checked, setChecked] = useState<string[]>(held ? held.checklist : [...CHECKLIST]);
  const [notes, setNotes] = useState(held?.notes ?? "");
  const [clientApprovedBy, setClientApprovedBy] = useState(held?.clientApprovedBy ?? "");
  // What this form started from. Sent with a save, so the server keeps what the office changed on the record in the
  // meantime (fields left alone here) and the technician's own changes win.
  const base = useRef<InstallationBase | null>(
    held
      ? {
          customerId: held.customerId ?? "",
          vehicleNo: held.vehicleNo,
          deviceId: held.deviceId,
          simNo: held.simNo ?? "",
          imei: held.imei ?? "",
          installDate: held.installDate,
          city: held.city ?? "",
          location: held.location,
          latitude: held.latitude != null ? held.latitude.toFixed(6) : "",
          longitude: held.longitude != null ? held.longitude.toFixed(6) : "",
          deviceType: held.deviceType,
          deviceBrand: held.deviceBrand,
          kind: kindOf(held.kind),
          hasTempSensor: held.hasTempSensor,
          checklist: held.checklist,
          notes: held.notes ?? "",
          clientApprovedBy: held.clientApprovedBy ?? "",
        }
      : null,
  );
  const [showChecklist, setShowChecklist] = useState(false);

  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);

  // Photos. A new form keeps them on the phone until Add Record; a held record's photos are saved at once.
  const [local, setLocal] = useState<PhotoItem[]>([]);
  const [remote, setRemote] = useState<PhotoItem[]>(() => remoteItems(held));
  const items = held ? remote : local;
  const localRef = useRef<PhotoItem[]>([]);
  localRef.current = local;
  useEffect(
    () => () => {
      for (const p of localRef.current) if (p.local) URL.revokeObjectURL(p.local.url);
    },
    [],
  );

  // Hold dialog
  const [holdOpen, setHoldOpen] = useState(false);
  const [reason, setReason] = useState(held?.holdBy ? "" : (held?.holdReason ?? ""));
  const [reasonError, setReasonError] = useState("");
  const [clearOpen, setClearOpen] = useState(false);

  // ---- Leaving with unsaved information: ask to put it on hold (or discard) first. ----
  const snapshot = JSON.stringify([vehicleNo, deviceId, company, date, city, location, pin, deviceType, deviceBrand, simNo, imei, checked, notes, clientApprovedBy]);
  const initial = useRef<string | null>(null);
  if (initial.current === null) initial.current = snapshot;
  const dirty = snapshot !== initial.current || (!held && local.length > 0);
  const allowLeave = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !allowLeave.current && currentLocation.pathname !== nextLocation.pathname,
  );
  const leaveOpen = blocker.state === "blocked" && !holdOpen;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Finished (saved, held or discarded): go on to where the technician was heading, or home. */
  function goOn() {
    allowLeave.current = true;
    if (blocker.state === "blocked") blocker.proceed();
    else navigate("/my-jobs");
  }

  const sites = useMemo(() => customers.find((c) => c.id === company)?.sites ?? [], [customers, company]);

  // ---- Uninstallation and tampering: the vehicle's earlier record fills the form (only fields still empty). ----
  const lookup = useVehicleAutofill({
    enabled: !held && kind !== "INSTALLATION",
    vehicleNo,
    search: fieldInstallations.lookupVehicle,
    onFound: (r) => {
      if (takesDeviceOff(r.latestKind)) return; // already uninstalled: nothing to fill, saving is refused
      if (!deviceId.trim() && r.deviceId) setDeviceId(r.deviceId);
      if (!company && r.customerId && customers.some((c) => c.id === r.customerId)) setCompany(r.customerId);
      if (!deviceType && r.deviceType) setDeviceType(r.deviceType);
      if (r.deviceBrand && kind !== "REMOVAL") setDeviceBrand(r.deviceBrand);
      if (!simNo.trim() && r.simNo) setSimNo(r.simNo);
      if (!imei.trim() && r.imei) setImei(r.imei);
      if (!location.trim() && r.location) {
        setLocation(r.location);
        if (!pin && r.latitude != null && r.longitude != null) setPin({ lat: r.latitude, lng: r.longitude });
      }
    },
  });
  // A vehicle whose latest record is an uninstallation can only be installed again: saving is held back.
  const removed = lookup.status === "found" && takesDeviceOff(lookup.record.latestKind);

  // New installation: the device stock fills SIM, type and IMEI from the Device ID (only fields still empty).
  const stock = useDeviceAutofill({
    enabled: !held && kind === "INSTALLATION",
    deviceId,
    search: fieldInstallations.lookupDevice,
    onFound: (d) => {
      if (d.status !== "FREE") return; // already installed: nothing to fill, saving is refused by the server
      if (!simNo.trim() && d.simNo) setSimNo(d.simNo);
      if (!imei.trim() && d.imei) setImei(d.imei);
      if (!deviceType && d.deviceType) setDeviceType(d.deviceType);
    },
  });
  const searching = lookup.status === "searching" || stock.status === "searching";

  function reset() {
    setVehicleNo("");
    setDeviceId("");
    setCompany("");
    setDate(todayLocal());
    setCity("");
    setLocation("");
    setPin(null);
    setDeviceType("");
    setDeviceBrand(options.defaultType);
    setSimNo("");
    setImei("");
    setChecked([...CHECKLIST]);
    setNotes("");
    setClientApprovedBy("");
    setReason("");
    for (const p of localRef.current) if (p.local) URL.revokeObjectURL(p.local.url);
    setLocal([]);
    setErrors({});
    setFormError(null);
    initial.current = JSON.stringify(["", "", "", todayLocal(), "", null, "", "", [...CHECKLIST], "", ""]);
  }

  const values = () => ({
    kind,
    vehicleNo,
    deviceId,
    simNo,
    imei,
    deviceBrand,
    installDate: date,
    city,
    location,
    latitude: pin ? pin.lat.toFixed(6) : "",
    longitude: pin ? pin.lng.toFixed(6) : "",
    hasTempSensor: false,
    checklist: checked as (typeof CHECKLIST)[number][],
    notes,
    clientApprovedBy,
  });

  // ---- Location of the installation: a saved site of the company, typed text, or the phone's position. ----
  async function useMyLocation() {
    setLocating(true);
    const res = await readPosition(15_000);
    setLocating(false);
    if ("error" in res) return toast.error(GEO_MESSAGE[res.error]);
    setPin({ lat: res.fix.lat, lng: res.fix.lng });
    if (!location.trim()) setLocation(`${res.fix.lat.toFixed(6)}, ${res.fix.lng.toFixed(6)}`);
  }

  // ---- Photos ----
  async function refreshRemote() {
    if (!held) return;
    setRemote(remoteItems(await fieldInstallations.get(held.id)));
  }

  async function addPhoto(slot: string | null, file: File) {
    if (held) {
      await fieldInstallations.uploadFile(held.id, file, file.name, slot ?? undefined);
      await refreshRemote();
      return;
    }
    const entry: PhotoItem = {
      key: `local-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      slot,
      kind: "PHOTO",
      name: file.name,
      local: { file, url: URL.createObjectURL(file) },
    };
    setLocal((list) => {
      // A labeled box holds one photo: a new one replaces the old. Other photos add up, 15 for each part.
      const labeled = !!slot && !isOtherSlot(slot);
      const gone = labeled ? list.filter((p) => p.slot === slot) : [];
      for (const g of gone) if (g.local) URL.revokeObjectURL(g.local.url);
      if (!labeled && list.filter((p) => p.kind === "PHOTO" && (slot ? p.slot === slot : !p.slot)).length >= OTHER_PHOTO_LIMIT) {
        URL.revokeObjectURL(entry.local!.url);
        toast.error(`You can add up to ${OTHER_PHOTO_LIMIT} other photos in each part.`);
        return list;
      }
      return [...list.filter((p) => !gone.includes(p)), entry];
    });
  }

  /** Each part has one video: `slot` is the part's video slot (null = the "after" video). A new one replaces the old. */
  async function addVideo(slot: string | null, file: File) {
    if (held) {
      await fieldInstallations.uploadFile(held.id, file, file.name, slot ?? undefined);
      await refreshRemote();
      return;
    }
    const entry: PhotoItem = {
      key: `local-video-${Date.now()}`,
      slot,
      kind: "VIDEO",
      name: file.name,
      local: { file, url: URL.createObjectURL(file) },
    };
    const same = (p: PhotoItem) => p.kind === "VIDEO" && (p.slot ?? null) === slot;
    setLocal((list) => {
      for (const g of list.filter(same)) if (g.local) URL.revokeObjectURL(g.local.url);
      return [...list.filter((p) => !same(p)), entry];
    });
  }

  async function removePhoto(item: PhotoItem) {
    if (held && item.remoteId) {
      await fieldInstallations.deleteFile(held.id, item.remoteId);
      await refreshRemote();
      return;
    }
    if (item.local) URL.revokeObjectURL(item.local.url);
    setLocal((list) => list.filter((p) => p.key !== item.key));
  }

  /** Uploads the photos chosen on a new form once its record exists. Returns how many failed. */
  async function uploadLocal(id: string) {
    let failed = 0;
    for (const p of local) {
      if (!p.local) continue;
      try {
        await fieldInstallations.uploadFile(id, p.local.file, p.local.file.name, p.slot ?? undefined);
      } catch {
        failed++;
      }
    }
    return failed;
  }

  // ---- Errors from the server go to the matching field. ----
  function showServerError(e: unknown) {
    if (e instanceof ApiError) {
      const next: Errors = {};
      for (const [k, msgs] of Object.entries(e.fieldErrors)) {
        const f = FIELD_OF[k];
        if (f && msgs[0]) next[f] = msgs[0];
      }
      setErrors(next);
      setFormError(e.message);
      toast.error(e.message);
    } else {
      setFormError("Something went wrong. Please try again.");
    }
  }

  /**
   * Without a signal the server cannot check the Device ID, SIM and IMEI now: the phone checks them against what it
   * holds (saves still waiting, and this technician's records). Returns false when the technician stops to fix it.
   */
  async function noLocalClash(): Promise<boolean> {
    if (!willQueue()) return true;
    const clash = await findLocalClash(values(), held?.id ?? null);
    if (!clash) return true;
    setErrors((prev) => ({ ...prev, [clash.field]: clash.message }));
    const advice = clash.sameVehicle
      ? "This looks like the same job saved twice. Save it again anyway?"
      : "One device or SIM can only be on one vehicle. Save anyway?";
    if (window.confirm(`${clash.message}\n\n${advice}`)) return true;
    setFormError(clash.message);
    toast.error(clash.message);
    return false;
  }

  // ---- Add Record ----
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || searching || removed) return;
    const next: Errors = {};
    if (!vehicleNo.trim()) next.vehicleNo = "Enter the vehicle number.";
    if (!deviceId.trim()) next.deviceId = "Enter the device ID.";
    // A removal or tampering needs only the vehicle number and Device ID: the rest may be unknown at that moment.
    const full = kind === "INSTALLATION";
    if (full && !company) next.company = "Choose a company.";
    if (!date) next.date = "Choose the date.";
    if (!city) next.city = CITY_REQUIRED;
    if (full && !location.trim()) next.location = "Enter the location.";
    if (full && !deviceType) next.deviceType = "Choose the device model.";
    if (full && !simNo.trim()) next.simNo = "Enter the SIM number.";
    if (full && !imei.trim()) next.imei = "Enter the IMEI number.";
    if (!clientApprovedBy.trim()) next.clientApprovedBy = CLIENT_APPROVAL_REQUIRED;

    // The same rules as the server (SIM digits, coordinates, lengths).
    const parsed = createInstallationSchema.safeParse({
      ...values(),
      customerId: company || (full ? "x" : ""),
      deviceType,
      fill: null,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const f = FIELD_OF[String(issue.path[0])];
        if (f && !next[f]) next[f] = issue.message;
      }
    }
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length > 0) {
      toast.error("Check the fields marked in red.");
      return;
    }

    if (!(await noLocalClash())) return;
    setBusy(true);
    try {
      // Where the technician is when saving: the office checks they were on site.
      const pos = await readPosition(15_000);
      if ("error" in pos) {
        const message = `${GEO_MESSAGE[pos.error]} It is needed to record that you are on site.`;
        setFormError(message);
        toast.error(message);
        return;
      }
      const input: InstallationInput = {
        ...values(),
        customerId: company,
        deviceType,
        fill: { lat: pos.fix.lat, lng: pos.fix.lng, accuracy: pos.fix.accuracy },
      };
      if (held) {
        const res = await fieldInstallations.complete(held.id, input, base.current);
        toast.success(
          res.queued
            ? `Record for ${vehicleNo.trim().toUpperCase()} saved on this phone. It is sent when you have a signal.`
            : `Record for ${vehicleNo.trim().toUpperCase()} saved.${mergedNote(res.data?.merged)}`,
        );
        goOn();
        return;
      }
      const { id, queued } = await fieldInstallations.create(input);
      // Photos follow the record: with a signal they upload now, without one they wait on the phone with it.
      const failed = await uploadLocal(id);
      if (failed > 0) toast.error(`${failed} file${failed === 1 ? "" : "s"} could not be saved. The record itself is saved.`);
      else if (queued) toast.success(`Record for ${vehicleNo.trim().toUpperCase()} saved on this phone. It is sent when you have a signal.`);
      else toast.success(`Record for ${vehicleNo.trim().toUpperCase()} saved.`);
      reset();
      goOn();
    } catch (err) {
      showServerError(err);
    } finally {
      setBusy(false);
    }
  }

  // ---- Put on hold (a reason is required) ----
  async function putOnHold() {
    if (!reason.trim()) {
      setReasonError("Tell us why you are putting it on hold.");
      return;
    }
    setReasonError("");
    if (!(await noLocalClash())) {
      setHoldOpen(false);
      return;
    }
    setBusy(true);
    try {
      const pos = await readPosition(8_000);
      const fix: Fix | null = "fix" in pos ? pos.fix : null;
      const input: HoldInstallationInput = {
        ...values(),
        customerId: company,
        deviceType,
        holdReason: reason,
        fill: fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } : null,
      };
      if (held) {
        const res = await fieldInstallations.updateHeld(held.id, input, base.current);
        toast.success(
          res.queued
            ? "Put on hold on this phone. It is sent when you have a signal."
            : `Put on hold.${mergedNote(res.data?.merged)}`,
        );
        goOn();
        return;
      }
      const { id, queued } = await fieldInstallations.hold(input);
      const failed = await uploadLocal(id);
      if (failed > 0) toast.error(`${failed} file${failed === 1 ? "" : "s"} could not be saved to the held record.`);
      else if (queued) toast.success("Put on hold on this phone. It is sent when you have a signal.");
      else toast.success("Put on hold. Find it under On hold on My jobs.");
      reset();
      setHoldOpen(false);
      goOn();
    } catch (err) {
      setHoldOpen(false);
      showServerError(err);
    } finally {
      setBusy(false);
    }
  }

  // ---- Clear all ----
  async function clearAll() {
    setClearOpen(false);
    if (held) {
      // On a held record this deletes the record itself (and its photos).
      setBusy(true);
      try {
        const res = await fieldInstallations.discard(held.id);
        toast.success(res.queued ? "Deleted on this phone. It is removed from the server when you have a signal." : "Held installation deleted.");
        goOn();
      } catch (err) {
        showServerError(err);
      } finally {
        setBusy(false);
      }
      return;
    }
    reset();
  }

  const allChecked = checked.length === CHECKLIST.length;

  /** Picking Removal sets the Magnum company and the Megatech device (the technician can still change them). */
  function pickKind(next: InstallationKind) {
    setKind(next);
    if (next !== "REMOVAL") return;
    const magnum = customers.find((c) => c.name.toLowerCase().includes(REMOVAL_DEFAULTS.companyMatch));
    if (magnum) setCompany(magnum.id);
    setDeviceType(REMOVAL_DEFAULTS.deviceModel);
    setDeviceBrand(REMOVAL_DEFAULTS.deviceType);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {formError && (
        <p role="alert" className="border-destructive/50 text-destructive rounded-md border px-3 py-2 text-sm">
          {formError}
        </p>
      )}

      <section className="bg-card space-y-4 rounded-xl border p-4">
        <Field label="Type" htmlFor="kind" hint="What you did on the vehicle.">
          <select id="kind" value={kind} onChange={(e) => pickKind(kindOf(e.target.value))} className={inputClass}>
            {INSTALLATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <h2 className="font-semibold">Add new record</h2>
        <Field label="Vehicle No." htmlFor="vehicleNo" error={errors.vehicleNo}>
          <input id="vehicleNo" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} autoCapitalize="characters" aria-invalid={!!errors.vehicleNo} className={inputClass} />
        </Field>
        <VehicleLookupNote lookup={lookup} />
        <Field label="Device ID" htmlFor="deviceId" error={errors.deviceId}>
          <input id="deviceId" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} autoCapitalize="characters" aria-invalid={!!errors.deviceId} className={inputClass} />
        </Field>
        <DeviceStockNote stock={stock} />
        <Field label="Company Name" htmlFor="company" error={errors.company}>
          <select id="company" value={company} onChange={(e) => setCompany(e.target.value)} aria-invalid={!!errors.company} className={inputClass}>
            <option value="">Choose a company…</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Date" htmlFor="date" error={errors.date}>
          <input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!errors.date} className={inputClass} />
        </Field>
        <Field label="City" htmlFor="city" error={errors.city}>
          <select id="city" value={city} onChange={(e) => setCity(e.target.value)} aria-invalid={!!errors.city} className={inputClass}>
            <option value="">Select city</option>
            {withCurrent(options.cities?.length ? options.cities : DEFAULT_DEVICE_OPTIONS.cities, city).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Location" htmlFor="location" error={errors.location}>
          <div className="space-y-2">
            <select
              aria-label="Saved company sites"
              value=""
              disabled={sites.length === 0}
              onChange={(e) => {
                const site = sites.find((x) => x.id === e.target.value);
                if (!site) return;
                setLocation(site.label);
                setPin(site.lat != null && site.lng != null ? { lat: site.lat, lng: site.lng } : null);
              }}
              className={inputClass}
            >
              <option value="">
                {sites.length > 0 ? "Choose one of the company's sites…" : company ? "This company has no saved sites" : "Choose a company first"}
              </option>
              {sites.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <input id="location" placeholder="e.g. Lahore" value={location} onChange={(e) => setLocation(e.target.value)} aria-invalid={!!errors.location} className={`${inputClass} flex-1`} />
              {pin && (
                <button
                  type="button"
                  aria-label="Remove pin"
                  onClick={() => {
                    setPin(null);
                    setLocation("");
                  }}
                  className="rounded-md border px-3"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <Button variant="outline" busy={locating} onClick={() => void useMyLocation()} className="w-full">
              <LocateFixed className="size-4" /> {pin ? "Update pin to my location" : "Use my location"}
            </Button>
            {pin && (
              <p className="text-muted-foreground text-xs tabular-nums">
                Pinned at {pin.lat.toFixed(6)}, {pin.lng.toFixed(6)}
              </p>
            )}
          </div>
        </Field>

        <Field label="Device model" htmlFor="deviceType" error={errors.deviceType}>
          <select id="deviceType" value={deviceType} onChange={(e) => setDeviceType(e.target.value)} aria-invalid={!!errors.deviceType} className={inputClass}>
            <option value="">Choose the device model…</option>
            {withCurrent(options.models, deviceType).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Device type" htmlFor="deviceBrand">
          <select id="deviceBrand" value={deviceBrand} onChange={(e) => setDeviceBrand(e.target.value)} className={inputClass}>
            {withCurrent(options.types, deviceBrand).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="SIM No." htmlFor="simNo" error={errors.simNo} hint="10 to 25 digits.">
          <input id="simNo" type="tel" inputMode="tel" placeholder="0300 1234567" value={simNo} onChange={(e) => setSimNo(e.target.value)} autoComplete="off" aria-invalid={!!errors.simNo} className={inputClass} />
        </Field>
        <Field label="IMEI" htmlFor="imei" error={errors.imei} hint="15 digits.">
          <input id="imei" type="tel" inputMode="numeric" maxLength={15} placeholder="15 digits" value={imei} onChange={(e) => setImei(e.target.value.replace(/\D/g, ""))} autoComplete="off" aria-invalid={!!errors.imei} className={inputClass} />
        </Field>
      </section>

      <section className="bg-card rounded-xl border">
        <div className="flex items-center justify-between gap-2 p-4">
          <button type="button" onClick={() => setShowChecklist((v) => !v)} aria-expanded={showChecklist} className="flex items-center gap-2 text-left">
            <ChevronDown className={`size-4 transition-transform ${showChecklist ? "" : "-rotate-90"}`} />
            <span className="font-semibold">
              Service checklist{" "}
              <span className="text-muted-foreground text-sm font-normal">
                ({checked.length}/{CHECKLIST.length})
              </span>
            </span>
          </button>
          {showChecklist && (
            <Button variant="outline" onClick={() => setChecked(allChecked ? [] : [...CHECKLIST])} className="px-3 py-1.5">
              {allChecked ? "Clear all" : "Select all"}
            </Button>
          )}
        </div>
        {showChecklist && (
          <div className="grid grid-cols-1 gap-3 border-t p-4">
            {CHECKLIST.map((item, n) => (
              <label key={item} htmlFor={`check-${n}`} className="flex items-center gap-3 text-sm">
                <input
                  id={`check-${n}`}
                  type="checkbox"
                  checked={checked.includes(item)}
                  onChange={(e) => setChecked((list) => (e.target.checked ? [...list, item] : list.filter((x) => x !== item)))}
                  className="size-5"
                />
                {item}
              </label>
            ))}
          </div>
        )}
      </section>

      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-2 px-1">
          <h2 className="font-semibold">Installation photos</h2>
          <span className="text-muted-foreground text-xs">
            {parts.flatMap((p) => p.slots).filter((s) => items.some((i) => i.slot === s.key && i.kind === "PHOTO")).length}/
            {parts.flatMap((p) => p.slots).length}
          </span>
        </div>
        <p className="text-muted-foreground px-1 text-xs">
          {held ? "Photos of a held record are saved as soon as you take them." : "Tap a box to take a photo. Retake replaces it."}
        </p>
        {parts.map((part, index) => (
          <PhotoGrid
            key={part.key}
            title={part.title}
            slots={part.slots}
            items={items}
            video={{ label: "Device", maxSeconds: INSTALLATION_VIDEO_SECONDS, slot: part.videoSlot }}
            // Photos saved with no marker (older records) are shown with the last part.
            other={{ max: OTHER_PHOTO_LIMIT, slot: part.otherSlot, legacy: index === parts.length - 1 }}
            otherTitle="Other photos"
            onPhoto={addPhoto}
            onVideo={(file) => addVideo(part.videoSlot, file)}
            onRemove={removePhoto}
          />
        ))}
      </div>

      <Field label="Client approved by" htmlFor="clientApprovedBy" error={errors.clientApprovedBy}>
        <input
          id="clientApprovedBy"
          placeholder="Name of the client's person (POC)"
          maxLength={100}
          autoComplete="off"
          value={clientApprovedBy}
          onChange={(e) => setClientApprovedBy(e.target.value)}
          aria-invalid={!!errors.clientApprovedBy}
          className={inputClass}
        />
      </Field>

      <Field label="Notes" htmlFor="notes" error={errors.notes}>
        <textarea id="notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
      </Field>

      <div className="flex flex-col gap-2 pb-2">
        <Button type="submit" busy={busy && !holdOpen} disabled={searching || removed}>
          Add Record
        </Button>
        <Button variant="outline" onClick={() => setHoldOpen(true)} disabled={busy}>
          <PauseCircle className="size-4" /> Put on hold
        </Button>
        <Button variant="ghost" onClick={() => setClearOpen(true)} disabled={busy} className="text-muted-foreground">
          <Eraser className="size-4" /> Clear all
        </Button>
      </div>

      {/* Put on hold: a reason is required */}
      <Modal
        open={holdOpen}
        title="Put on hold"
        description="Tell us why. You can finish this installation later from My jobs, under On hold."
        onClose={() => !busy && setHoldOpen(false)}
        footer={
          <>
            <Button onClick={() => void putOnHold()} busy={busy}>
              Put on hold
            </Button>
            <Button variant="outline" onClick={() => setHoldOpen(false)} disabled={busy}>
              Cancel
            </Button>
          </>
        }
      >
        <Field label="Reason" htmlFor="hold-reason" error={reasonError}>
          <textarea
            id="hold-reason"
            rows={3}
            maxLength={300}
            placeholder="e.g. Waiting for the customer"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError("");
            }}
            className={inputClass}
          />
        </Field>
      </Modal>

      {/* Leaving with unsaved information */}
      <Modal
        open={leaveOpen}
        title="Leave this installation?"
        description="You have information that is not saved. Put it on hold to finish later, or leave and lose it."
        onClose={() => blocker.state === "blocked" && blocker.reset()}
        footer={
          <>
            <Button onClick={() => setHoldOpen(true)}>Put on hold</Button>
            <Button variant="outline" onClick={() => blocker.state === "blocked" && blocker.reset()}>
              Keep editing
            </Button>
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={() => {
                allowLeave.current = true;
                if (blocker.state === "blocked") blocker.proceed();
              }}
            >
              Leave without saving
            </Button>
          </>
        }
      />

      {/* Clear all */}
      <Modal
        open={clearOpen}
        title={held ? "Delete this held installation?" : "Clear the form?"}
        description={
          held
            ? "Clear all will delete this held installation and its photos. This cannot be undone."
            : "Everything you entered, including the photos, will be removed."
        }
        onClose={() => setClearOpen(false)}
        footer={
          <>
            <Button variant="danger" onClick={() => void clearAll()}>
              {held ? "Delete it" : "Clear all"}
            </Button>
            <Button variant="outline" onClick={() => setClearOpen(false)}>
              Cancel
            </Button>
          </>
        }
      />
    </form>
  );
}

/** Says what the search of the device stock is doing or found. */
function DeviceStockNote({ stock }: { stock: DeviceAutofill }) {
  if (stock.status === "idle") return null;
  const phoneOnly = "source" in stock && stock.source === "phone";
  const scope = phoneOnly ? " Searched the stock saved on this phone only." : "";
  let text: string;
  let tone = "text-muted-foreground";
  if (stock.status === "searching") text = "Searching the device stock…";
  else if (stock.status === "found" && stock.record.status === "USED") {
    text = `Device ${stock.record.deviceId} is already installed${stock.record.vehicleNo ? ` on vehicle ${stock.record.vehicleNo}` : ""}.${scope}`;
    tone = "text-destructive";
  } else if (stock.status === "found" && stock.record.status === "FAULTY") {
    text = `Device ${stock.record.deviceId} is marked faulty. Choose another device.${scope}`;
    tone = "text-destructive";
  } else if (stock.status === "found") {
    text = `Device found in stock. SIM, device type and IMEI filled in. Change anything that is different.${scope}`;
    tone = "text-green-700";
  } else if (stock.status === "none") text = `Not in the device stock. Fill the SIM, device type and IMEI yourself.${scope}`;
  else text = "Could not search the device stock. Fill the SIM, device type and IMEI yourself.";
  return (
    <p role="status" aria-live="polite" className={`-mt-2 flex items-center gap-2 text-xs ${tone}`}>
      {stock.status === "searching" && <Loader2 className="size-3.5 animate-spin" />}
      {text}
    </p>
  );
}

/** The list with the record's current value added when the office has since turned it off or renamed it. */
const withCurrent = (list: string[], current: string) => (current && !list.includes(current) ? [...list, current] : list);

/** Says what the search for the vehicle's earlier record is doing or found. */
function VehicleLookupNote({ lookup }: { lookup: VehicleAutofill }) {
  if (lookup.status === "idle") return null;
  const phoneOnly = "source" in lookup && lookup.source === "phone";
  const scope = phoneOnly ? " Searched the records saved on this phone only." : "";
  let text: string;
  let tone = "text-muted-foreground";
  if (lookup.status === "searching") text = "Searching for an earlier record of this vehicle…";
  else if (lookup.status === "found" && takesDeviceOff(lookup.record.latestKind)) {
    text = `${alreadyUninstalledMessage(lookup.record.vehicleNo, lookup.record.latestDate)}${scope}`;
    tone = "text-destructive";
  } else if (lookup.status === "found") {
    text = `Record found. Details filled from the ${KIND_LABEL[lookup.record.kind].toLowerCase()} of ${lookup.record.installDate}. Change anything that is different.${scope}`;
    tone = "text-green-700";
  } else if (lookup.status === "none") {
    text = `No earlier record found for this vehicle. Fill the form yourself.${scope}`;
    tone = "text-destructive";
  } else {
    text = "Could not search. Fill the form yourself.";
    tone = "text-destructive";
  }
  return (
    <p role="status" aria-live="polite" className={`-mt-2 flex items-center gap-2 text-xs ${tone}`}>
      {lookup.status === "searching" && <Loader2 className="size-3.5 animate-spin" />}
      {text}
    </p>
  );
}

/** A held record's saved files as grid items. */
const FIELD_NAME: Record<string, string> = {
  customerId: "company",
  vehicleNo: "vehicle number",
  deviceId: "device ID",
  simNo: "SIM number",
  imei: "IMEI",
  installDate: "date",
  location: "location",
  latitude: "position",
  longitude: "position",
  deviceType: "device model",
  deviceBrand: "device type",
  hasTempSensor: "temperature sensor",
  checklist: "checklist",
  notes: "notes",
  clientApprovedBy: "client approval",
  city: "city",
};

/** " The office's changes to the location were kept." — when the server merged an edit made by the office. */
function mergedNote(merged?: string[]): string {
  if (!merged || merged.length === 0) return "";
  const names = [...new Set(merged.map((f) => FIELD_NAME[f] ?? f))];
  return ` The office's changes to the ${names.join(", ")} were kept.`;
}

function remoteItems(d?: InstallationDetail): PhotoItem[] {
  if (!d) return [];
  return [...d.files, ...d.photos].map((f) => ({
    key: f.id,
    remoteId: f.id,
    slot: f.slot,
    kind: f.kind === "VIDEO" ? "VIDEO" : "PHOTO",
    name: f.fileName,
  }));
}
