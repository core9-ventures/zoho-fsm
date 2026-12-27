"use client";

import { useMemo, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Bot, Info, Loader2, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { resetNdTestConfigAction, saveNdTestConfigAction } from "@/modules/nd/nd.actions";
import {
  ND_ALARM_TYPES,
  ND_CHECK_FIELDS,
  ND_CHECK_SOURCE,
  type NdAlarmType,
  type NdCheckParams,
  type NdCheckSetting,
  type NdTestConfig,
} from "@/modules/nd/nd.schema";

/** The inspection rules: general limits, then one card per check (on/off, order, name, limits, fix). */
export function NdSettingsForm({ initial, live }: { initial: NdTestConfig; live: boolean }) {
  const [config, setConfig] = useState<NdTestConfig>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(config) !== saved;
  const on = config.checks.filter((c) => c.enabled).length;

  const setCheck = (i: number, patch: Partial<NdCheckSetting>) =>
    setConfig((c) => ({ ...c, checks: c.checks.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const setParam = (i: number, patch: Partial<NdCheckParams>) =>
    setConfig((c) => ({ ...c, checks: c.checks.map((x, j) => (j === i ? { ...x, params: { ...x.params, ...patch } } : x)) }));
  const move = (i: number, by: -1 | 1) =>
    setConfig((c) => {
      const j = i + by;
      if (j < 0 || j >= c.checks.length) return c;
      const checks = [...c.checks];
      [checks[i], checks[j]] = [checks[j], checks[i]];
      return { ...c, checks };
    });

  const save = () =>
    start(async () => {
      const res = await saveNdTestConfigAction(config);
      if (!res.ok) {
        const first = res.fieldErrors ? Object.values(res.fieldErrors).flat()[0] : undefined;
        return void toast.error(first ?? res.error);
      }
      setConfig(res.data);
      setSaved(JSON.stringify(res.data));
      toast.success("Inspection rules saved. They apply to the next test.");
    });

  const reset = () =>
    start(async () => {
      const res = await resetNdTestConfigAction();
      if (!res.ok) return void toast.error(res.error);
      setConfig(res.data);
      setSaved(JSON.stringify(res.data));
      toast.success("Back to the default settings.");
    });

  return (
    <div className="space-y-4 pb-20">
      <div className="flex gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
        <p>
          {live
            ? "The test runs live on the DriveSense alert APIs with these settings: which checks run, their order and names, the limits, the number of tries and the fix messages. Camera angle has no API yet, so the bot leaves it for the Core9 team to check by hand."
            : "DriveSense is not set up here, so the test results are simulated. The limits (minutes, alert types, attachments) apply once DriveSense is set up."}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">General</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <NumberField
            id="nd-tries"
            label="Tries before escalating"
            hint="After this many failed tests the bot hands the vehicle to the Core9 ND team."
            value={config.maxTries}
            min={1}
            max={10}
            unit="tries"
            onChange={(v) => setConfig((c) => ({ ...c, maxTries: v }))}
          />
          <NumberField
            id="nd-window"
            label="Test window"
            hint="How far back alerts and positions are looked for when a test runs."
            value={config.windowMinutes}
            min={5}
            max={1440}
            unit="minutes"
            onChange={(v) => setConfig((c) => ({ ...c, windowMinutes: v }))}
          />
          <NumberField
            id="nd-auto"
            label="Automatic re-checks"
            hint="After a failed test, or a screenshot whose vehicle was not found (for example the trip is not in TMS yet), the bot checks again by itself this many times. 0 turns it off. They do not count as tries."
            value={config.autoRetries}
            min={0}
            max={10}
            unit="checks"
            onChange={(v) => setConfig((c) => ({ ...c, autoRetries: v }))}
          />
          <NumberField
            id="nd-auto-wait"
            label="Time between automatic re-checks"
            hint="How long the bot waits before each automatic check."
            value={config.autoRetrySeconds}
            min={10}
            max={1800}
            unit="seconds"
            onChange={(v) => setConfig((c) => ({ ...c, autoRetrySeconds: v }))}
          />
          <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5 sm:col-span-2">
            <div className="space-y-0.5">
              <Label htmlFor="nd-auto-messages">A message for every automatic re-check</Label>
              <p className="text-muted-foreground text-xs">
                On: the bot posts the result of each re-check and when the next one runs. Off: it posts only when the vehicle passes, or after
                the last re-check.
              </p>
            </div>
            <Switch
              id="nd-auto-messages"
              checked={config.autoRetryMessages}
              disabled={config.autoRetries === 0}
              onCheckedChange={(v) => setConfig((c) => ({ ...c, autoRetryMessages: v }))}
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex items-end justify-between gap-2">
        <div>
          <h2 className="font-semibold">Checks</h2>
          <p className="text-muted-foreground text-sm">
            {on} of {config.checks.length} turned on. They run from top to bottom.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {config.checks.map((c, i) => (
          <CheckCard
            key={c.key}
            index={i}
            total={config.checks.length}
            check={c}
            onChange={(p) => setCheck(i, p)}
            onParam={(p) => setParam(i, p)}
            onMove={(by) => move(i, by)}
          />
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="size-4" /> What the bot will say
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="rounded-lg border border-sky-500/30 bg-sky-50 px-3 py-2 text-sky-950 dark:bg-sky-950/60 dark:text-sky-50">
            GLTE-512: Testing OK ✔ All {on} check{on === 1 ? "" : "s"} passed. The vehicle can start its trip.
          </p>
          <p className="rounded-lg border border-sky-500/30 bg-sky-50 px-3 py-2 text-sky-950 dark:bg-sky-950/60 dark:text-sky-50">
            GLTE-512: Not OK ✖ (try 1 of {config.maxTries}). {firstOn(config)?.label ?? "A check"}: … Fix: {firstOn(config)?.fix || "…"}{" "}
            {config.autoRetries > 0
              ? `I will check again by myself every ${config.autoRetrySeconds} seconds, up to ${config.autoRetries} time${config.autoRetries === 1 ? "" : "s"}. You can also send "check again" or "dobara" once it is fixed.`
              : 'When it is fixed, send "check again" or "dobara".'}
          </p>
        </CardContent>
      </Card>

      <div className="bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky bottom-0 -mx-1 flex items-center justify-between gap-2 border-t px-1 py-3 backdrop-blur">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="outline" disabled={pending}>
              <RotateCcw /> Reset to defaults
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset the inspection rules?</AlertDialogTitle>
              <AlertDialogDescription>
                All checks are turned on again with their original names, limits and fixes, and tries go back to 3. Tests
                already done keep their results.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={reset}>Reset</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <div className="flex items-center gap-3">
          {dirty && <span className="text-muted-foreground text-xs">Unsaved changes</span>}
          <Button type="button" onClick={save} disabled={pending || !dirty}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} Save settings
          </Button>
        </div>
      </div>
    </div>
  );
}

const firstOn = (c: NdTestConfig) => c.checks.find((x) => x.enabled);

function CheckCard({
  index,
  total,
  check,
  onChange,
  onParam,
  onMove,
}: {
  index: number;
  total: number;
  check: NdCheckSetting;
  onChange: (p: Partial<NdCheckSetting>) => void;
  onParam: (p: Partial<NdCheckParams>) => void;
  onMove: (by: -1 | 1) => void;
}) {
  const id = `nd-check-${check.key.toLowerCase()}`;
  const fields = ND_CHECK_FIELDS[check.key];
  return (
    <Card className={cn("transition-opacity", !check.enabled && "opacity-60")}>
      <CardContent className="space-y-4 p-4">
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
              check.enabled ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground",
            )}
            aria-hidden
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={`${id}-label`} className="sr-only">
              Name of the check
            </Label>
            <Input
              id={`${id}-label`}
              value={check.label}
              maxLength={120}
              onChange={(e) => onChange({ label: e.target.value })}
              className="font-medium"
            />
            <p className="text-muted-foreground text-xs">Data: {ND_CHECK_SOURCE[check.key]}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUp />
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={index === total - 1} onClick={() => onMove(1)}>
              <ArrowDown />
            </Button>
            <Switch
              checked={check.enabled}
              onCheckedChange={(v) => onChange({ enabled: v })}
              aria-label={check.enabled ? "Turn this check off" : "Turn this check on"}
              className="ml-2"
            />
          </div>
        </div>

        {check.enabled && (
          <div className="space-y-4 pl-11">
            {fields.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2">
                {fields.map((f) =>
                  f.kind === "alarms" ? (
                    <AlarmPicker
                      key={f.name}
                      id={`${id}-alarms`}
                      label={f.label}
                      hint={f.hint}
                      group={check.key === "ADAS" ? "ADAS" : "DSM"}
                      value={check.params.alarmTypes ?? []}
                      onChange={(v) => onParam({ alarmTypes: v })}
                    />
                  ) : f.kind === "text" ? (
                    <div key={f.name} className="space-y-1.5">
                      <Label htmlFor={`${id}-${f.name}`}>{f.label}</Label>
                      <Input
                        id={`${id}-${f.name}`}
                        value={check.params[f.name] ?? ""}
                        maxLength={80}
                        onChange={(e) => onParam({ [f.name]: e.target.value })}
                      />
                      {f.hint && <p className="text-muted-foreground text-xs">{f.hint}</p>}
                    </div>
                  ) : (
                    <NumberField
                      key={f.name}
                      id={`${id}-${f.name}`}
                      label={f.label}
                      hint={f.hint}
                      value={check.params[f.name] ?? f.min}
                      min={f.min}
                      max={f.max}
                      unit={f.unit}
                      onChange={(v) => onParam({ [f.name]: v })}
                    />
                  ),
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-fix`}>Fix the bot tells the technician when this check fails</Label>
              <Textarea
                id={`${id}-fix`}
                value={check.fix ?? ""}
                maxLength={300}
                rows={2}
                onChange={(e) => onChange({ fix: e.target.value })}
                placeholder="For example: Switch the ignition on and wait 5 minutes."
              />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Math.round(Number(e.target.value)))}
          className="w-28"
        />
        <span className="text-muted-foreground text-sm">{unit}</span>
      </div>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

function AlarmPicker({
  id,
  label,
  hint,
  group,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  group: "DSM" | "ADAS";
  value: NdAlarmType[];
  onChange: (v: NdAlarmType[]) => void;
}) {
  const options = useMemo(() => ND_ALARM_TYPES.filter((a) => a.group === group), [group]);
  return (
    <fieldset className="space-y-1.5 sm:col-span-2">
      <legend id={id} className="text-sm font-medium">
        {label}
      </legend>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={id}>
        {options.map((a) => {
          const picked = value.includes(a.key);
          return (
            <button
              key={a.key}
              type="button"
              aria-pressed={picked}
              onClick={() => onChange(picked ? value.filter((v) => v !== a.key) : [...value, a.key])}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                picked
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {a.label}
            </button>
          );
        })}
      </div>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </fieldset>
  );
}
