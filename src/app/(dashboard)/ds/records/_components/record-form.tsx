"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { AlertTriangle, Loader2, Lock, MapPin, Trash2, Unlock, Upload } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { SignaturePad } from "@/components/ds/domain/signature-pad";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { plain } from "@/lib/ds/labels";
import { cn } from "@/lib/ds/utils";
import {
  ALL_TYPES,
  CAMS,
  CHECKS,
  EV_CATS,
  hwLabel,
  REGIONS,
  REQUIRED_SHOTS,
  STAGES,
  TAMPER,
} from "@/modules/ds/fleet/derive";
import {
  archiveRecordAction,
  removeEvidenceAction,
  requestCorrectionAction,
  saveRecordAction,
  submitRecordAction,
  unlockRecordAction,
} from "@/modules/ds/records/records.actions";
import { HW_STATES, OPEN_STATUS, type RecordInput } from "@/modules/ds/records/records.schema";

const COMMON_HW = ["GPS", "SIM", "SD Card", "Harness"];
const INSTALLS = ["New Installation", "Reinstallation"];

export type FormEvidence = { id: string; kind: string; category: string | null; fileName: string };

export type RecordFormProps = {
  code: string | null;
  initial: RecordInput;
  vehicles: { id: string; plate: string; transporter: string; servicedQ: boolean; hw: Record<string, boolean> }[];
  devices: { serial: string; stage: string; vid: string; owner: string }[];
  /** Who can own a fitted device: this client's inventory, or Core9. */
  owners: { value: string; label: string }[];
  staff: string[];
  evidence: FormEvidence[];
  state: {
    status: string;
    locked: boolean;
    correction: { reason?: string } | null;
    archived: boolean;
    submitted: boolean;
  };
  perms: { write: boolean; approve: boolean; pics: boolean };
};

/** The record form (legacy forms.js:15-238): every activity type, checks, evidence, signatures, lock and correction. */
export function RecordForm({
  code,
  initial,
  vehicles,
  devices,
  owners,
  staff,
  evidence,
  state,
  perms,
}: RecordFormProps) {
  const router = useRouter();
  const [d, setD] = useState<RecordInput>(initial);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [pending, start] = useTransition();
  const [uploading, setUploading] = useState(0);
  const readOnly = !perms.write || state.archived || (state.locked && !state.correction);
  const set = <K extends keyof RecordInput>(k: K, v: RecordInput[K]) => setD((x) => ({ ...x, [k]: v }));
  const veh = vehicles.find((v) => v.id === d.vid);
  const onVehicle = devices.filter((x) => x.vid === d.vid && x.stage === "Installed");
  const inStock = devices.filter((x) => ["Available", "Allocated", "Repaired"].includes(x.stage));
  const isInstall = INSTALLS.includes(d.type);
  const needsOld = d.type === "Device Removal" || d.type === "Device Replacement";
  const err = (k: string) => errors[`data.${k}`]?.[0] ?? errors[k]?.[0];

  // Warnings, not errors: they tell the person what will happen and never block saving.
  const warnings: string[] = [];
  if (!state.submitted && veh && d.type === "Service" && veh.servicedQ)
    warnings.push(`${veh.plate} was already serviced this quarter. This visit will be logged as an extra visit.`);
  const chosen = devices.find((x) => x.serial === (d.device ?? ""));
  if (!state.submitted && isInstall) {
    if (d.deviceOwner === "Core9-owned" || chosen?.owner === "Core9")
      warnings.push(`This device belongs to Core9, not ${owners[0].label}.`);
    else if (d.device && !chosen)
      warnings.push("This serial number is not in stock. It will be added as a new device.");
  }

  // A new visit starts with every part that is already on the vehicle marked OK; change only what is faulty,
  // missing or replaced. Parts the vehicle does not have stay "Not checked".
  const filled = useRef(false);
  useEffect(() => {
    if (code || filled.current || !veh || Object.keys(d.hwCheck).length) return;
    const ok = Object.fromEntries([...CAMS, ...COMMON_HW].filter((h) => veh.hw[h]).map((h) => [h, "OK" as const]));
    if (Object.keys(ok).length) {
      filled.current = true;
      setD((x) => ({ ...x, hwCheck: ok }));
    }
  }, [code, veh, d.hwCheck]);

  // A draft is kept on this phone while typing, so a dropped signal or a closed page loses nothing.
  const draftKey = `ds-visit-draft:${code ?? "new"}`;
  const [restore, setRestore] = useState<RecordInput | null>(null);
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    if (readOnly) return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const saved = JSON.parse(raw) as RecordInput;
        if (JSON.stringify(saved) !== JSON.stringify(initial)) setRestore(saved);
      }
    } catch {
      /* no storage: no draft */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening the form
  }, []);
  useEffect(() => {
    if (readOnly || restore) return;
    const t = setTimeout(() => {
      try {
        if (JSON.stringify(d) === JSON.stringify(initial)) localStorage.removeItem(draftKey);
        else localStorage.setItem(draftKey, JSON.stringify(d));
      } catch {
        /* storage full or blocked */
      }
    }, 500);
    return () => clearTimeout(t);
  }, [d, readOnly, restore, draftKey, initial]);

  const save = (then?: (code: string) => Promise<void>) =>
    start(async () => {
      let res: Awaited<ReturnType<typeof saveRecordAction>>;
      try {
        res = await saveRecordAction(code, d);
      } catch {
        // No signal: the draft stays on this phone and goes out as soon as the signal is back.
        setQueued(true);
        toast.message("No signal. Your visit is kept on this phone and will be saved when the signal is back.");
        return;
      }
      setQueued(false);
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* nothing to clear */
      }
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        toast.error(res.error);
        return;
      }
      setErrors({});
      if (then) await then(res.data.code);
      else {
        toast.success("Saved");
        if (!code) router.replace(`/ds/records/${encodeURIComponent(res.data.code)}/edit`);
        else router.refresh();
      }
    });

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!queued) return;
    const go = () => saveRef.current();
    window.addEventListener("online", go);
    return () => window.removeEventListener("online", go);
  }, [queued]);

  const submit = () =>
    save(async (c) => {
      const res = await submitRecordAction(c);
      if (!res.ok) {
        toast.error(res.error);
        if (!code) router.replace(`/ds/records/${encodeURIComponent(c)}/edit`);
        return;
      }
      toast.success("Submitted and locked");
      router.replace(`/ds/records/${encodeURIComponent(c)}`);
    });

  const uploadTo = async (target: string, files: File[], category: string) => {
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const fd = new FormData();
        fd.set("file", file);
        fd.set("category", category);
        if (d.gps) {
          fd.set("lat", String(d.gps.lat));
          fd.set("lng", String(d.gps.lng));
        }
        const res = await fetch(`/api/v1/ds/records/${encodeURIComponent(target)}/evidence`, {
          method: "POST",
          body: fd,
          headers: { "x-requested-with": "portal" },
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) toast.error(`${file.name}: ${body.message ?? "upload failed"}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  // Pictures can be added straight away: a new visit is saved as a draft first, then the picture goes onto it.
  const upload = (list: FileList | null, category: string) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    if (code) return void uploadTo(code, files, category).then(() => router.refresh());
    save(async (c) => {
      await uploadTo(c, files, category);
      router.replace(`/ds/records/${encodeURIComponent(c)}/edit`);
    });
  };

  const gpsNow = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) =>
        set("gps", { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), src: "Phone location" }),
      () => toast.error("Location is not available"),
      { enableHighAccuracy: true, timeout: 10_000 },
    );

  const evByCat = useMemo(() => {
    const o: Record<string, FormEvidence[]> = {};
    for (const e of evidence) (o[e.category ?? "After"] ??= []).push(e);
    return o;
  }, [evidence]);

  return (
    <div className="space-y-4 pb-24">
      {state.locked && !state.correction && (
        <Card className="border-emerald-600/40 py-3">
          <CardContent className="flex flex-wrap items-center gap-3 px-4 text-sm">
            <Lock className="size-4" /> <b>Submitted and locked.</b> To change it, an admin unlocks it for correction
            with a reason.
            <div className="ml-auto flex gap-2">
              {perms.approve && code && (
                <ReasonDialog
                  trigger={
                    <Button size="sm" variant="outline">
                      <Unlock /> Unlock for correction
                    </Button>
                  }
                  title="Unlock record for correction"
                  label="Reason for correction"
                  run={(r) => unlockRecordAction(code, r)}
                  onDone={() => router.refresh()}
                />
              )}
              {!perms.approve && perms.write && code && (
                <ReasonDialog
                  trigger={
                    <Button size="sm" variant="outline">
                      Request a correction
                    </Button>
                  }
                  title="Request a correction"
                  label="What needs to change, and why?"
                  run={(r) => requestCorrectionAction(code, r)}
                />
              )}
            </div>
          </CardContent>
        </Card>
      )}
      {state.correction && (
        <Card className="border-amber-500/50 py-3">
          <CardContent className="px-4 text-sm">
            <b>Unlocked for correction.</b> Reason: {state.correction.reason}. Make the change and submit again.
          </CardContent>
        </Card>
      )}

      {restore && (
        <Card className="border-sky-500/50 py-3">
          <CardContent className="flex flex-wrap items-center gap-3 px-4 text-sm">
            <span>You have an unsaved draft of this visit on this phone.</span>
            <div className="ml-auto flex gap-2">
              <Button
                size="sm"
                onClick={() => {
                  setD(restore);
                  setRestore(null);
                }}
              >
                Use the draft
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  try {
                    localStorage.removeItem(draftKey);
                  } catch {
                    /* nothing to clear */
                  }
                  setRestore(null);
                }}
              >
                Discard it
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {queued && (
        <Card className="border-amber-500/50 py-3">
          <CardContent className="px-4 text-sm">
            <b>Waiting for signal.</b> Your visit is kept on this phone and will be saved on its own when the signal is
            back.
          </CardContent>
        </Card>
      )}
      {warnings.length > 0 && (
        <Card className="border-amber-500/50 py-3">
          <CardContent className="space-y-1 px-4 text-sm">
            {warnings.map((w) => (
              <p key={w} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" /> {w}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Visit</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Activity" error={err("type")}>
            <NativeSelect
              value={d.type}
              disabled={readOnly || state.submitted}
              onChange={(e) => set("type", e.target.value)}
            >
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {plain(t)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label="Vehicle"
            error={err("vid")}
            hint={
              veh?.transporter ??
              (d.newVehicle ? "Not in the fleet yet: it is added when you save (fill in the details below)" : undefined)
            }
          >
            <Input
              list="vehicles"
              disabled={readOnly || state.submitted}
              defaultValue={veh?.plate ?? d.newVehicle?.plate ?? ""}
              placeholder="Type a plate"
              onChange={(e) => {
                const typed = e.target.value.trim();
                const v = vehicles.find((x) => x.plate.toUpperCase() === typed.toUpperCase());
                setD((x) => ({
                  ...x,
                  vid: v?.id ?? "",
                  // An installation on a plate the fleet does not have yet adds that vehicle.
                  newVehicle:
                    !v && typed.length >= 3 && INSTALLS.includes(x.type)
                      ? { transporter: "", region: "", ...x.newVehicle, plate: typed }
                      : null,
                }));
              }}
            />
            <datalist id="vehicles">
              {vehicles.map((v) => (
                <option key={v.id} value={v.plate}>
                  {v.transporter}
                </option>
              ))}
            </datalist>
          </Field>
          {d.newVehicle && !d.vid && (
            <>
              <Field label="Transporter (new vehicle)" error={err("newVehicle.transporter")}>
                <Input
                  value={d.newVehicle.transporter}
                  disabled={readOnly || state.submitted}
                  onChange={(e) => set("newVehicle", { ...d.newVehicle!, transporter: e.target.value })}
                  placeholder="e.g. P_BSL_LH"
                />
              </Field>
              <Field label="Region (new vehicle)" error={err("newVehicle.region")}>
                <NativeSelect
                  value={d.newVehicle.region}
                  disabled={readOnly || state.submitted}
                  onChange={(e) => set("newVehicle", { ...d.newVehicle!, region: e.target.value })}
                >
                  <option value="">Choose region</option>
                  {REGIONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </NativeSelect>
              </Field>
            </>
          )}
          <Field label="Date" error={err("date")}>
            <Input type="date" value={d.date} disabled={readOnly} onChange={(e) => set("date", e.target.value)} />
          </Field>
          <Field label="Technician" error={err("techName")}>
            <Input
              list="staff"
              value={d.techName ?? ""}
              disabled={readOnly}
              onChange={(e) => set("techName", e.target.value)}
            />
            <datalist id="staff">
              {staff.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <Field label="Location">
            <div className="flex gap-2">
              <Input value={d.location ?? ""} disabled={readOnly} onChange={(e) => set("location", e.target.value)} />
              {!readOnly && (
                <Button type="button" variant="outline" size="icon" onClick={gpsNow} title="Use my location">
                  <MapPin />
                </Button>
              )}
            </div>
            {d.gps && (
              <p className="text-muted-foreground text-xs">
                GPS {d.gps.lat}, {d.gps.lng}
              </p>
            )}
          </Field>
          <details className="sm:col-span-2 lg:col-span-3">
            <summary className="text-primary cursor-pointer text-sm">More details (time, status, PO number)</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Time">
                <Input
                  type="time"
                  value={d.time ?? ""}
                  disabled={readOnly}
                  onChange={(e) => set("time", e.target.value)}
                />
              </Field>
              {!state.submitted && (
                <Field label="Status">
                  <NativeSelect
                    value={d.status}
                    disabled={readOnly}
                    onChange={(e) => set("status", e.target.value as RecordInput["status"])}
                  >
                    {OPEN_STATUS.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              <Field label="PO number">
                <Input value={d.po ?? ""} disabled={readOnly} onChange={(e) => set("po", e.target.value)} />
              </Field>
            </div>
          </details>
        </CardContent>
      </Card>

      {(isInstall || needsOld) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Device</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={isInstall ? "Device to install" : "Device being removed"} error={err("device")}>
              <Input
                list="device-list"
                value={d.device ?? ""}
                disabled={readOnly || state.submitted}
                onChange={(e) => set("device", e.target.value.trim())}
                placeholder="Serial number"
                className="font-mono"
              />
              <datalist id="device-list">
                {(isInstall ? inStock : onVehicle).map((x) => (
                  <option key={x.serial} value={x.serial}>
                    {x.stage}
                  </option>
                ))}
              </datalist>
            </Field>
            {(isInstall || d.type === "Device Replacement") && (
              <Field
                label="Device owner"
                error={err("deviceOwner")}
                hint="Who owns the device being fitted. A new serial is registered with this owner."
              >
                <NativeSelect
                  value={d.deviceOwner ?? ""}
                  disabled={readOnly || state.submitted}
                  onChange={(e) => set("deviceOwner", e.target.value)}
                >
                  <option value="">Choose…</option>
                  {owners.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {d.type === "Device Replacement" && (
              <Field label="Replacement device" error={err("newDevice")}>
                <Input
                  list="stock-list"
                  value={d.newDevice ?? ""}
                  disabled={readOnly || state.submitted}
                  onChange={(e) => set("newDevice", e.target.value.trim())}
                  className="font-mono"
                />
                <datalist id="stock-list">
                  {inStock.map((x) => (
                    <option key={x.serial} value={x.serial} />
                  ))}
                </datalist>
              </Field>
            )}
            {needsOld && (
              <Field label="Removed device goes to">
                <NativeSelect
                  value={d.removeTo ?? ""}
                  disabled={readOnly || state.submitted}
                  onChange={(e) => set("removeTo", e.target.value)}
                >
                  <option value="">
                    {d.type === "Device Removal" ? "Removed (default)" : "Awaiting Repair (default)"}
                  </option>
                  {STAGES.filter((s) => s !== "Installed").map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {d.type === "Device Removal" && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={d.leaving}
                  disabled={readOnly || state.submitted}
                  onChange={(e) => set("leaving", e.target.checked)}
                />
                Vehicle is leaving the fleet (permanently uninstalled)
              </label>
            )}
          </CardContent>
        </Card>
      )}

      {d.type !== "Device Removal" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Hardware check</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[...CAMS, ...COMMON_HW].map((h) => (
              <label key={h} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
                {hwLabel(h)}
                <NativeSelect
                  className="w-32"
                  value={d.hwCheck[h] ?? ""}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = { ...d.hwCheck };
                    if (e.target.value) next[h] = e.target.value as (typeof HW_STATES)[number];
                    else delete next[h];
                    set("hwCheck", next);
                  }}
                >
                  <option value="">Not checked</option>
                  {HW_STATES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </NativeSelect>
              </label>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tampering found</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-1.5">
          {TAMPER.map((t) => {
            const on = d.tampering.includes(t);
            return (
              <button
                key={t}
                type="button"
                disabled={readOnly}
                onClick={() => set("tampering", on ? d.tampering.filter((x) => x !== t) : [...d.tampering, t])}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs",
                  on ? "border-red-600 bg-red-600 text-white" : "hover:bg-accent",
                )}
              >
                {t}
              </button>
            );
          })}
        </CardContent>
      </Card>

      {d.type !== "Device Removal" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Checklist</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {CHECKS.map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={!!d.checks[c]}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = { ...d.checks };
                    if (e.target.checked) next[c] = true;
                    else delete next[c];
                    set("checks", next);
                  }}
                />
                {c}
              </label>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Evidence {uploading > 0 && <Loader2 className="ml-2 inline size-4 animate-spin" />}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-muted-foreground text-sm">
            Take the three photos with the phone camera: before, after and the delivery challan. They are needed to
            submit the visit{!code ? "; the first photo saves the visit as a draft" : ""}.
          </p>
          {EV_CATS.filter((cat) => cat !== "Tampering Evidence" || d.tampering.length > 0).map((cat) => {
            const shot = REQUIRED_SHOTS.includes(cat);
            return (
              <div key={cat} className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {cat}
                  {(shot || cat === "Tampering Evidence") && (
                    <span className={evByCat[cat]?.length ? "text-xs text-emerald-600" : "text-xs text-amber-600"}>
                      {evByCat[cat]?.length ? "Done" : "Required"}
                    </span>
                  )}
                  <Badge variant="outline">{evByCat[cat]?.length ?? 0}</Badge>
                  {!readOnly && perms.pics && (
                    <label className="text-primary ml-auto inline-flex cursor-pointer items-center gap-1 text-xs">
                      <Upload className="size-3" /> {shot ? "Take photo" : "Add"}
                      <input
                        type="file"
                        multiple={!shot}
                        accept={shot ? "image/*" : "image/*,video/*,application/pdf"}
                        {...(shot ? { capture: "environment" as const } : {})}
                        className="hidden"
                        onChange={(e) => upload(e.target.files, cat)}
                      />
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(evByCat[cat] ?? []).map((e) => (
                    <div key={e.id} className="relative">
                      <a href={`/api/v1/attachments/${e.id}?inline=1`} target="_blank" rel="noopener noreferrer">
                        {e.kind === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element -- private file route
                          <img
                            src={`/api/v1/attachments/${e.id}?inline=1&thumb=1`}
                            alt={e.fileName}
                            className="size-20 rounded-md border object-cover"
                          />
                        ) : (
                          <span className="flex size-20 items-center justify-center rounded-md border p-1 text-center text-xs">
                            {e.fileName}
                          </span>
                        )}
                      </a>
                      {!readOnly && (
                        <button
                          type="button"
                          aria-label="Remove"
                          className="bg-background absolute -top-2 -right-2 rounded-full border p-1"
                          onClick={() =>
                            start(async () => {
                              if (!code) return;
                              const res = await removeEvidenceAction(code, e.id);
                              if (!res.ok) toast.error(res.error);
                              router.refresh();
                            })
                          }
                        >
                          <Trash2 className="size-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Notes</CardTitle>
        </CardHeader>
        <CardContent>
          <Textarea value={d.notes ?? ""} disabled={readOnly} onChange={(e) => set("notes", e.target.value)} rows={4} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Signatures</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-sm">Technician</p>
            <SignaturePad
              label="Technician signature"
              value={d.sig?.tech ?? null}
              disabled={readOnly}
              onChange={(v) => set("sig", { ...(d.sig ?? {}), tech: v })}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm">Customer</p>
            <SignaturePad
              label="Customer signature"
              value={d.sig?.customer ?? null}
              disabled={readOnly}
              onChange={(v) => set("sig", { ...(d.sig ?? {}), customer: v })}
            />
            <Input
              placeholder="Customer name"
              value={d.sig?.customerName ?? ""}
              disabled={readOnly}
              onChange={(e) => set("sig", { ...(d.sig ?? {}), customerName: e.target.value })}
            />
          </div>
        </CardContent>
      </Card>

      {!readOnly && (
        <div className="bg-background/95 fixed inset-x-0 bottom-0 z-30 flex flex-wrap justify-end gap-2 border-t p-3 md:left-60">
          {code && perms.approve && (
            <ReasonDialog
              trigger={
                <Button variant="ghost" className="mr-auto">
                  Archive
                </Button>
              }
              title="Archive record"
              label="Reason for archiving"
              note="Archived records leave lists and counts but are never deleted."
              run={(r) => archiveRecordAction(code, r)}
              onDone={() => router.push("/ds/installation")}
            />
          )}
          <Button variant="outline" disabled={pending || uploading > 0} onClick={() => save()}>
            {pending && <Loader2 className="animate-spin" />} Save
          </Button>
          <Button disabled={pending || uploading > 0} onClick={submit}>
            <Lock /> Submit and lock
          </Button>
        </div>
      )}
    </div>
  );
}
