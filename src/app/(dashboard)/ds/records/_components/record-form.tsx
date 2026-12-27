"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, Loader2, Lock, MapPin, PlayCircle, Unlock } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { SignaturePad } from "@/components/ds/domain/signature-pad";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { plain } from "@/lib/ds/labels";
import { readFix } from "@/lib/geo";
import { cn } from "@/lib/ds/utils";
import { drafts, reopenVisit, visitOutbox, type Draft } from "@/lib/ds/visit-client";
import type { Moment, WaitingFile, WaitingVisit } from "@/lib/ds/visit-store";
import {
  ALL_TYPES,
  CAMS,
  CHECKS,
  hwLabel,
  REGIONS,
  STAGES,
  TAMPER,
} from "@/modules/ds/fleet/derive";
import {
  archiveRecordAction,
  removeEvidenceAction,
  requestCorrectionAction,
  unlockRecordAction,
} from "@/modules/ds/records/records.actions";
import { validate } from "@/modules/ds/records/records.rules";
import { HW_STATES, OPEN_STATUS, type RecordInput } from "@/modules/ds/records/records.schema";
import { EvidenceCard } from "./evidence-card";

const COMMON_HW = ["GPS", "SIM", "SD Card", "Harness"];
const INSTALLS = ["New Installation", "Reinstallation"];

export type FormEvidence = { id: string; kind: string; category: string | null; slot: string | null; fileName: string };

export type RecordFormProps = {
  code: string | null;
  initial: RecordInput;
  vehicles: { id: string; plate: string; transporter: string; servicedQ: boolean; hw: Record<string, boolean> }[];
  devices: { serial: string; stage: string; vid: string; owner: string }[];
  /** Who can own a fitted device: this client's inventory, or Core9. */
  owners: { value: string; label: string }[];
  staff: string[];
  evidence: FormEvidence[];
  /** A technician starts the visit and finishes it; the place of both is saved, as in the technician app. */
  visit: { tech: boolean; startedAt: string | null };
  state: {
    status: string;
    locked: boolean;
    correction: { reason?: string } | null;
    archived: boolean;
    submitted: boolean;
  };
  perms: { write: boolean; approve: boolean; pics: boolean };
  /** Whose visit it is and for which client: what waits on the phone is only ever sent for both. */
  me: { id: string; customer: string; customerName: string };
};

/**
 * The visit form. "Log another visit" opens an empty one in the same page, so a technician can go on without a signal,
 * when no new page can be opened.
 */
export function RecordForm(props: RecordFormProps) {
  const [n, setN] = useState(0);
  const { type, date, techName } = props.initial;
  const next: RecordFormProps = {
    ...props,
    code: null,
    initial: { type, date, techName, vid: "", status: "Draft", leaving: false, tampering: [], checks: {}, hwCheck: {} },
    evidence: [],
    visit: { ...props.visit, startedAt: null },
    state: { status: "Draft", locked: false, correction: null, archived: false, submitted: false },
  };
  return <VisitForm key={n} {...(n ? next : props)} onAnother={() => setN(n + 1)} />;
}

/** The record form (legacy forms.js:15-238): every activity type, checks, evidence, signatures, lock and correction. */
function VisitForm({
  code,
  initial,
  vehicles,
  devices,
  owners,
  staff,
  evidence,
  visit,
  state,
  perms,
  me,
  onAnother,
}: RecordFormProps & { onAnother: () => void }) {
  const router = useRouter();
  const [d, setD] = useState<RecordInput>(initial);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [pending, start] = useTransition();
  const [locating, setLocating] = useState(false);
  /** This visit on the phone: its code, or for a new one an id made here. */
  const [visitId, setVisitId] = useState(() => code ?? crypto.randomUUID());
  const [files, setFiles] = useState<WaitingFile[]>([]);
  const [wait, setWait] = useState<WaitingVisit | null>(null);
  /** Started in this form; it stays known after the start itself was sent. */
  const [begun, setBegun] = useState<string | null>(null);
  const startedAt =
    visit.startedAt ??
    (begun && new Date(begun).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) + (wait?.begin ? ", kept on this phone" : ""));
  const toStart = visit.tech && !startedAt && !state.submitted;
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
  const [restore, setRestore] = useState<Draft | null>(null);
  useEffect(() => {
    if (readOnly) return;
    const saved = drafts.read(code);
    if (saved && JSON.stringify(saved.d) !== JSON.stringify(initial)) setRestore(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening the form
  }, []);
  useEffect(() => {
    if (readOnly || restore) return;
    const t = setTimeout(() => {
      if (JSON.stringify(d) === JSON.stringify(initial) && !files.length) drafts.clear(code);
      else drafts.write(code, { d, visit: visitId });
    }, 500);
    return () => clearTimeout(t);
  }, [d, readOnly, restore, code, initial, visitId, files.length]);

  // What of this visit still waits on the phone.
  const look = useCallback(async () => {
    setFiles(await visitOutbox.filesOf(visitId));
    const v = (await visitOutbox.visitOf(visitId)) ?? null;
    setWait(v);
    if (v?.begin) setBegun(v.begin.at);
  }, [visitId]);
  useEffect(() => {
    void look();
    return visitOutbox.subscribe(() => void look());
  }, [look]);

  const typed = useRef(d);
  typed.current = d;
  // Sent in the background while this page is open: go on with the visit as the portal has it.
  const sending = useRef(false);
  const lastSent = useRef<string | null>(null);
  useEffect(
    () =>
      visitOutbox.onSent((id, newCode, v) => {
        if (id !== visitId || sending.current) return;
        if (v.submit) return router.replace(`/ds/records/${encodeURIComponent(newCode)}`);
        // Typed on after it was kept: that is offered as a draft on the next page.
        if (lastSent.current && JSON.stringify(typed.current) !== lastSent.current) drafts.write(newCode, { d: typed.current, visit: newCode });
        if (code) router.refresh();
        else router.replace(`/ds/records/${encodeURIComponent(newCode)}/edit`);
      }),
    [visitId, code, router],
  );

  /** Keeps the visit on the phone and sends it. Without a signal it waits there and goes out by itself. */
  const save = (said: string, part: { data?: RecordInput; begin?: Moment; submit?: Moment } = {}) =>
    start(async () => {
      const data = part.data ?? d;
      sending.current = true;
      setRestore(null);
      try {
        await visitOutbox.put({
          visit: visitId,
          code,
          owner: me.id,
          customer: me.customer,
          customerName: me.customerName,
          label: `${veh?.plate ?? d.newVehicle?.plate ?? "No plate"} · ${plain(data.type)}`,
          data,
          begin: part.begin ?? null,
          submit: part.submit ?? null,
        });
        lastSent.current = JSON.stringify(data);
        const res = await visitOutbox.send(visitId);
        const at = (c: string, page = "/edit") => `/ds/records/${encodeURIComponent(c)}${page}`;
        if (res.state === "waiting") {
          toast.message("No connection. It is kept on this phone and sent when the signal is back.");
          return;
        }
        if (res.state === "refused") {
          // The person is looking at the form: it is corrected here, not in the waiting list.
          await visitOutbox.drop(visitId);
          setErrors(res.fieldErrors ?? {});
          toast.error(res.error);
          if (!res.code || code) return code ? router.refresh() : undefined;
          drafts.clear(null);
          await visitOutbox.moveFiles(visitId, res.code);
          return router.replace(at(res.code));
        }
        setErrors({});
        drafts.clear(code);
        toast.success(said);
        if (part.submit) router.replace(at(res.code, ""));
        else if (code) router.refresh();
        else router.replace(at(res.code));
      } catch {
        toast.error("This phone could not keep the visit. It may be almost full: free some space and try again.");
      } finally {
        sending.current = false;
      }
    });

  const whereAmI = async (timeout: number) => {
    setLocating(true);
    const fix = await readFix(timeout);
    setLocating(false);
    return fix;
  };

  const startWork = async () => {
    const at = new Date().toISOString();
    const fix = await whereAmI(8_000);
    if (!fix) toast.error("Your location was not saved. Turn on location and allow it for this site.");
    const data: RecordInput = { ...d, status: "In progress" };
    setD(data);
    save("Work started.", { data, begin: { fix, at } });
  };

  const submit = async () => {
    // Told now, at the vehicle, and not hours later when the signal is back. The portal checks the same rules again.
    if (!state.submitted && !state.correction) {
      const missing = validate(
        {
          type: d.type,
          vid: d.vid || null,
          device: d.device || null,
          newDevice: d.newDevice || null,
          techName: d.techName || null,
          deviceOwner: d.deviceOwner ?? "",
          tampering: d.tampering,
          sig: d.sig ?? null,
          correction: null,
          hasLinks: false,
          evidenceCats: [...evidence, ...files].map((f) => f.category ?? ""),
        },
        !!veh || !!d.newVehicle,
      );
      setErrors(missing.length ? { _: missing } : {});
      if (missing.length) return void toast.error(`Not ready to submit: ${missing.join("; ")}.`);
    }
    const onSite = visit.tech && !state.submitted;
    const at = new Date().toISOString();
    const fix = onSite ? await whereAmI(15_000) : null;
    if (onSite && !fix)
      return void toast.error(
        "We could not get your location. Turn on location, allow it for this site in your browser settings, and submit again. It is needed to record that you are on site.",
      );
    save("Submitted and locked", { submit: { fix, at } });
  };

  /** Pictures go to the phone's memory first. On a saved visit they are sent at once; a new visit takes them along when it is saved. */
  const addFile = async (file: File, category: string, slot: string | null) => {
    const gps = d.gps ? { lat: d.gps.lat, lng: d.gps.lng } : null;
    try {
      await visitOutbox.addFile({ visit: visitId, owner: me.id, category, slot, name: file.name, blob: file, gps });
    } catch {
      toast.error("The photo could not be kept. This phone may be almost full: free some space and try again.");
      return false;
    }
    if (code) void sendFiles(code);
    return true;
  };
  const sendFiles = async (code: string) => {
    sending.current = true;
    await visitOutbox.put({ data: null, begin: null, submit: null, visit: visitId, code, owner: me.id, customer: me.customer, customerName: me.customerName, label: `${veh?.plate ?? "Visit"} · ${plain(d.type)}` });
    const res = await visitOutbox.send(visitId);
    sending.current = false;
    if (res.state === "refused") {
      await visitOutbox.drop(visitId);
      toast.error(res.error);
    }
    router.refresh();
  };

  const gpsNow = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) =>
        set("gps", { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), src: "Phone location" }),
      () => toast.error("Location is not available"),
      { enableHighAccuracy: true, timeout: 10_000 },
    );

  return (
    <div className="space-y-4 pb-40 md:pb-24">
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
                  setD(restore.d);
                  if (!code) setVisitId(restore.visit);
                  setRestore(null);
                }}
              >
                Use the draft
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  drafts.clear(code);
                  if (!code) void visitOutbox.drop(restore.visit, true);
                  setRestore(null);
                }}
              >
                Discard it
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {errors._ && (
        <Card className="border-destructive/60 py-3">
          <CardContent className="px-4 text-sm">
            <b>Still needed to submit</b>
            <ul className="mt-1 list-disc pl-5">
              {errors._.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {wait?.error && !pending && (
        <Card className="border-destructive/60 py-3">
          <CardContent className="flex flex-wrap items-center gap-3 px-4 text-sm">
            <span className="min-w-0 flex-1">
              <b>Not accepted by the portal.</b> {wait.error}
            </span>
            {wait.code && !code ? (
              <Button size="sm" onClick={async () => router.replace(await reopenVisit(wait))}>
                Correct it
              </Button>
            ) : (
              <span className="text-muted-foreground">Correct it below and send it again.</span>
            )}
          </CardContent>
        </Card>
      )}
      {wait && !wait.error && !pending && (
        <Card className="border-amber-500/50 py-3">
          <CardContent className="flex flex-wrap items-center gap-3 px-4 text-sm">
            <span className="min-w-0 flex-1">
              <b>{wait.submit ? "Submitted on this phone." : "Kept on this phone."}</b> It is sent on its own when the
              signal is back.
            </span>
            <Button size="sm" variant="outline" onClick={onAnother}>
              Log another visit
            </Button>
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

      <Card id="tampering">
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

      <EvidenceCard
        type={d.type}
        saved={evidence}
        waiting={files}
        tampering={d.tampering.length > 0}
        closed={readOnly || !perms.pics}
        onAdd={addFile}
        onRemove={async (id) => {
          const res = await removeEvidenceAction(code!, id).catch(() => null);
          router.refresh();
          return res ?? { ok: false, error: "No connection. Remove it when you have a signal." };
        }}
        onRemoveWaiting={(id) => visitOutbox.dropFile(id)}
      />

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
        <div className={`bg-background/95 fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 flex flex-wrap justify-end gap-2 border-t p-3 md:bottom-0 ${visit.tech ? "" : "md:left-60"}`}>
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
          {visit.tech && !state.submitted && (
            <p className="text-muted-foreground mr-auto self-center text-xs">
              {startedAt ? `Started ${startedAt}` : "Your location is saved when you start and when you submit."}
            </p>
          )}
          <Button variant="outline" disabled={pending || locating} onClick={() => save("Saved")}>
            {pending && <Loader2 className="animate-spin" />} Save
          </Button>
          {toStart ? (
            <Button disabled={pending || locating} onClick={startWork}>
              {locating ? <Loader2 className="animate-spin" /> : <PlayCircle />} Start work
            </Button>
          ) : (
            <Button disabled={pending || locating} onClick={submit}>
              {locating ? <Loader2 className="animate-spin" /> : <Lock />} Submit and lock
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
