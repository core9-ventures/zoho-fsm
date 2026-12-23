import { useMemo, useRef, useState } from "react";
import { Camera, FileText, Image as ImageIcon, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "../../api";
import { ndApi } from "../../api/nd";
import { useAsync } from "../../data/useAsync";
import { shrinkPhoto } from "../../lib/photo";
import { Button, Field, LoadError, Spinner, inputClass } from "../../ui/kit";
import { PageHeader } from "../../ui/parts";
import { useToast } from "../../ui/toast";
import { loadNdOptions, sizeText, splitSite } from "./ndShared";

type Errors = Partial<Record<"site" | "vehicleNo" | "bilty" | "other" | "note" | "form", string>>;

/**
 * The gate's request for a vehicle test: plant, vehicle (the transporter and device fill in from it), the Bilty photo
 * and an optional second file. Saving starts the test; the result also comes in the ND chat.
 */
export function NdNewEntry() {
  const navigate = useNavigate();
  const toast = useToast();
  const { data: opts, error: optsError, loading, reload } = useAsync(() => loadNdOptions(true), []);
  const [siteChoice, setSite] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [bilty, setBilty] = useState<File | null>(null);
  const [other, setOther] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const sites = opts?.sites ?? [];
  const site = sites.length === 1 ? sites[0].code : siteChoice;
  const choices = useMemo(() => (opts?.vehicles ?? []).filter((v) => v.site === site), [opts, site]);
  const vehicle = choices.find((v) => v.vehicleNo === vehicleNo);

  if (loading && !opts) return <Spinner />;
  if (optsError && !opts) return <LoadError error={optsError} onRetry={() => void reload()} />;

  async function submit() {
    const next: Errors = {};
    if (!site) next.site = "Choose the plant.";
    if (!vehicleNo) next.vehicleNo = "Choose the vehicle.";
    if (!bilty) next.bilty = "Add the Bilty photo.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const shrink = (f: File | null) => (f && f.type.startsWith("image/") ? shrinkPhoto(f) : Promise.resolve(f));
      const [b, o] = await Promise.all([shrink(bilty), shrink(other)]);
      const saved = await ndApi.createEntry({ site, vehicleNo, note, bilty: b!, other: o });
      toast.success(`${vehicleNo}: entry saved, the vehicle test has started.`);
      navigate(`/nd/entries/${saved.id}`, { replace: true });
    } catch (e) {
      if (e instanceof ApiError) {
        const fe = e.fieldErrors;
        setErrors({
          site: fe.site?.[0],
          vehicleNo: fe.vehicleNo?.[0],
          bilty: fe.bilty?.[0] ?? fe.file?.[0],
          other: fe.other?.[0],
          note: fe.note?.[0],
          form: e.message,
        });
      } else setErrors({ form: "The entry could not be saved." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="New vehicle entry" subtitle="The bot tests the vehicle as soon as you save." back={{ to: "/nd/entries", label: "Vehicle entries" }} />
      {opts?.error && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{opts.error}</p>}

      <Field label="Plant" htmlFor="nd-site" error={errors.site}>
        <select
          id="nd-site"
          value={site}
          disabled={sites.length === 1}
          onChange={(e) => {
            setSite(e.target.value);
            setVehicleNo("");
          }}
          className={inputClass}
          aria-invalid={!!errors.site}
        >
          {sites.length !== 1 && <option value="">Choose the plant</option>}
          {sites.map((s) => (
            <option key={s.code} value={s.code}>
              {splitSite(s.name).name}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="Vehicle number"
        htmlFor="nd-vehicle"
        error={errors.vehicleNo}
        hint={site && choices.length === 0 ? "No vehicle of this plant is waiting for its test." : undefined}
      >
        <select
          id="nd-vehicle"
          value={vehicleNo}
          disabled={!site || choices.length === 0}
          onChange={(e) => setVehicleNo(e.target.value)}
          className={inputClass}
          aria-invalid={!!errors.vehicleNo}
        >
          <option value="">{site ? "Choose the vehicle" : "Choose the plant first"}</option>
          {choices.map((v) => (
            <option key={v.vehicleNo} value={v.vehicleNo}>
              {v.vehicleNo}
            </option>
          ))}
        </select>
      </Field>

      {vehicle && (
        <div className="bg-muted/50 grid grid-cols-2 gap-2 rounded-lg p-3 text-sm">
          <div>
            <p className="text-muted-foreground text-xs">Transporter</p>
            <p className="truncate font-medium">{vehicle.transporter || "—"}</p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">Device</p>
            <p className="truncate font-medium">{vehicle.deviceId || "—"}</p>
          </div>
        </div>
      )}

      <FilePick label="Bilty photo" file={bilty} onFile={setBilty} error={errors.bilty} />
      <FilePick label="Second file (driver or vehicle photo)" hint="Optional." file={other} onFile={setOther} error={errors.other} />

      <Field label="Note" htmlFor="nd-note" error={errors.note} hint="Optional, for example the trip or the driver's request.">
        <textarea id="nd-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} className={inputClass} />
      </Field>

      {errors.form && (
        <p role="alert" className="text-destructive text-sm">
          {errors.form}
        </p>
      )}
      <Button busy={busy} onClick={() => void submit()} className="w-full">
        Save and start the test
      </Button>
    </div>
  );
}

/** A photo from the camera or the gallery (or a PDF), with a preview and a remove button. */
function FilePick({ label, hint, file, onFile, error }: { label: string; hint?: string; file: File | null; onFile: (f: File | null) => void; error?: string }) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const choose = (f: File | undefined) => {
    if (!f) return;
    if (url) URL.revokeObjectURL(url);
    setUrl(f.type.startsWith("image/") ? URL.createObjectURL(f) : null);
    onFile(f);
  };
  return (
    <Field label={label} error={error} hint={hint}>
      {file ? (
        <div className="bg-card flex items-center gap-3 rounded-lg border p-2">
          {url ? (
            <img src={url} alt={label} className="size-16 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="bg-muted flex size-16 shrink-0 items-center justify-center rounded-md">
              <FileText className="size-6" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{file.name}</p>
            <p className="text-muted-foreground text-xs">{sizeText(file.size)}</p>
          </div>
          <button
            type="button"
            aria-label={`Remove the ${label.toLowerCase()}`}
            onClick={() => {
              if (url) URL.revokeObjectURL(url);
              setUrl(null);
              onFile(null);
            }}
            className="rounded-full p-2"
          >
            <X className="size-5" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => camera.current?.click()}>
            <Camera className="size-4" /> Camera
          </Button>
          <Button variant="outline" onClick={() => gallery.current?.click()}>
            <ImageIcon className="size-4" /> Gallery / PDF
          </Button>
        </div>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ""))} />
      <input ref={gallery} type="file" accept="image/*,application/pdf" hidden onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ""))} />
    </Field>
  );
}
