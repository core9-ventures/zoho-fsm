import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useParams } from "react-router-dom";
import { ApiError } from "../../api";
import { ND_FILE_LABEL, ndApi } from "../../api/nd";
import { AuthImage } from "../../components/AuthImage";
import { useAsync } from "../../data/useAsync";
import { Button, LoadError, Spinner } from "../../ui/kit";
import { KV, PageHeader, Section } from "../../ui/parts";
import { useToast } from "../../ui/toast";
import { CheckIcon, NdStatusBadge, loadNdOptions, splitSite, whenIn } from "./ndShared";

/** One vehicle entry: its test checks (what failed and how to fix it), its files, and "Check again". */
export function NdEntryDetail() {
  const { id = "" } = useParams();
  const toast = useToast();
  const { data: e, error, loading, reload } = useAsync(() => ndApi.entry(id), [id]);
  const { data: opts } = useAsync(() => loadNdOptions(), []);
  const [busy, setBusy] = useState(false);
  const tz = opts?.timeZone ?? "Asia/Karachi";

  if (loading && !e) return <Spinner />;
  if (error && !e) return <LoadError error={error} onRetry={() => void reload()} />;
  if (!e) return null;

  // The latest file of each slot (a new Bilty photo replaces the older one on screen).
  const files = Object.keys(ND_FILE_LABEL)
    .map((slot) => [...e.files].reverse().find((f) => f.slot === slot))
    .filter((f): f is NonNullable<typeof f> => !!f);

  return (
    <div className="space-y-4">
      <PageHeader title={e.vehicleNo} back={{ to: "/nd/entries", label: "Vehicle entries" }} />
      <Section title="Test" right={<NdStatusBadge status={e.testStatus} />}>
        {e.checks.length === 0 ? (
          <p className="text-muted-foreground text-sm">The test has not run yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {e.checks.map((c) => (
              <li key={c.key} className="flex gap-2 text-sm">
                <CheckIcon status={c.status} />
                <div className="min-w-0">
                  <p className="font-medium">{c.label}</p>
                  {c.note && <p className="text-muted-foreground text-xs">{c.note}</p>}
                  {c.fix && c.status === "FAIL" && (
                    <p className="mt-0.5 text-xs">
                      <span className="font-semibold">Fix: </span>
                      {c.fix}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {e.result && <p className="text-muted-foreground border-t pt-2 text-sm whitespace-pre-wrap">{e.result}</p>}
        {e.testStatus !== "OK" && (
          <Button
            variant="outline"
            busy={busy}
            className="w-full"
            onClick={() => {
              setBusy(true);
              ndApi
                .retest(e.id)
                .then(
                  () => toast.success("Tested again. The result is also in the ND chat."),
                  (err) => toast.error(err instanceof ApiError ? err.message : "Could not test again."),
                )
                .finally(() => {
                  setBusy(false);
                  void reload();
                });
            }}
          >
            {!busy && <RefreshCw className="size-4" />} Check again
          </Button>
        )}
      </Section>
      <Section title="Details">
        <KV
          rows={[
            ["Plant", splitSite(e.siteName).name],
            ["Transporter", e.transporter],
            ["Device", e.deviceId],
            ["Tries", e.attempts ? String(e.attempts) : ""],
            ["Tested", e.testedAt ? whenIn(e.testedAt, tz) : ""],
            ["Sent", whenIn(e.createdAt, tz)],
            ["Note", e.note],
          ]}
        />
      </Section>
      {files.length > 0 && (
        <Section title="Files">
          <div className="grid grid-cols-2 gap-3">
            {files.map((f) => (
              <figure key={f.id} className="space-y-1">
                {f.kind === "PHOTO" ? (
                  <AuthImage id={f.id} alt={f.fileName} className="aspect-square w-full rounded-lg object-cover" />
                ) : (
                  <div className="bg-muted flex aspect-square w-full items-center justify-center rounded-lg p-2 text-center text-xs break-all">{f.fileName}</div>
                )}
                <figcaption className="text-muted-foreground text-xs">{ND_FILE_LABEL[f.slot ?? ""] ?? f.fileName}</figcaption>
              </figure>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
