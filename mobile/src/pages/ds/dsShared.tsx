import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Check, ChevronDown, Filter } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError, dsApi, type DsMe, type DsTone } from "../../api";
import { dsChoice } from "../../data/dsChoice";
import { Badge, Button, Modal } from "../../ui/kit";

/**
 * What every DriveSense screen shares: who is signed in for DriveSense (clients, fleets, pages, rights) and the
 * client and fleets picked. Changing either bumps `version`, and every DriveSense screen loads again.
 */
type DsCtx = {
  me: DsMe | null;
  error: ApiError | null;
  loading: boolean;
  version: number;
  reload: () => void;
  setClient: (id: string) => void;
  setFleets: (ticks: string[]) => void;
};

const Ctx = createContext<DsCtx | null>(null);

export function DsProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<DsMe | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  const load = useCallback(() => {
    setLoading(true);
    dsApi
      .me()
      .then((m) => {
        setMe(m);
        setError(null);
      })
      .catch((e) => {
        // 401/403: no DriveSense access (no client ticked): the menu just leaves DriveSense out.
        setMe(null);
        setError(e instanceof ApiError ? e : new ApiError("Could not load DriveSense.", 0));
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load, version]);

  const value: DsCtx = {
    me,
    error,
    loading,
    version,
    reload: () => setVersion((v) => v + 1),
    setClient: (id) => {
      dsChoice.setClient(id);
      setVersion((v) => v + 1);
    },
    setFleets: (ticks) => {
      dsChoice.setFleets(ticks);
      setVersion((v) => v + 1);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDs() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useDs outside DsProvider");
  return c;
}

/** The client and fleet picker at the top of every DriveSense screen (the website's header boxes). */
export function DsBar() {
  const { me, setClient, setFleets } = useDs();
  const [open, setOpen] = useState(false);
  const [ticks, setTicks] = useState<string[]>([]);
  if (!me) return null;
  const all = me.fleets.flatMap((t) => [t.value, ...t.fleets.map((f) => f.value)]);
  const label =
    me.picked.length === 0
      ? "All fleets"
      : me.fleets
          .flatMap((t) => [t, ...t.fleets])
          .filter((x) => me.picked.includes(x.value))
          .map((x) => x.label)
          .join(" + ");
  const toggle = (v: string) => setTicks((s) => (s.includes(v) ? s.filter((x) => x !== v) : [...s, v]));

  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
      {me.clients.length > 1 ? (
        <label className="bg-card relative flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium">
          <span className="max-w-40 truncate">{me.client.name}</span>
          <ChevronDown className="size-4" />
          <select
            aria-label="Client"
            value={me.client.id}
            onChange={(e) => setClient(e.target.value)}
            className="absolute inset-0 opacity-0"
          >
            {me.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="bg-card shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium">{me.client.name}</span>
      )}
      {all.length > 1 && (
        <button
          type="button"
          onClick={() => {
            setTicks(me.picked);
            setOpen(true);
          }}
          className="bg-card flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium"
        >
          <Filter className="size-3.5" />
          <span className="max-w-48 truncate">{label}</span>
        </button>
      )}
      <Modal
        open={open}
        title="Fleets to look at"
        description="Every list and number shows only the fleets ticked. None ticked = all fleets."
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button
              onClick={() => {
                setFleets(ticks);
                setOpen(false);
              }}
            >
              Show these fleets
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setFleets([]);
                setOpen(false);
              }}
            >
              All fleets
            </Button>
          </>
        }
      >
        <div className="max-h-[50vh] space-y-3 overflow-y-auto">
          {me.fleets.map((t) => (
            <div key={t.value} className="space-y-1">
              <Tick on={ticks.includes(t.value)} onClick={() => toggle(t.value)} label={t.label} strong />
              {t.fleets
                .filter((f) => f.value !== t.value)
                .map((f) => (
                  <div key={f.value} className="pl-6">
                    <Tick on={ticks.includes(f.value)} onClick={() => toggle(f.value)} label={f.label} />
                  </div>
                ))}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}

function Tick({ on, onClick, label, strong }: { on: boolean; onClick: () => void; label: string; strong?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="flex w-full items-center gap-2 py-1.5 text-left text-sm">
      <span className={`flex size-5 items-center justify-center rounded border ${on ? "bg-primary text-primary-foreground border-transparent" : ""}`}>
        {on && <Check className="size-3.5" />}
      </span>
      <span className={strong ? "font-medium" : ""}>{label}</span>
    </button>
  );
}

const toneClass: Record<DsTone, string> = {
  "": "",
  g: "text-emerald-600 dark:text-emerald-400",
  a: "text-amber-600 dark:text-amber-400",
  r: "text-destructive",
};

/** A DriveSense number (the website's tiles). Tappable when it opens a list. */
export function DsTileCard({ label, value, hint, to, tone = "" }: { label: string; value: ReactNode; hint?: string; to?: string | null; tone?: DsTone }) {
  const body = (
    <div className="bg-card h-full rounded-xl border p-3">
      <p className="text-muted-foreground text-xs leading-snug">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold tabular-nums ${toneClass[tone]}`}>{value}</p>
      {hint && <p className="text-muted-foreground mt-0.5 text-[11px] leading-snug">{hint}</p>}
    </div>
  );
  return to ? (
    <Link to={to} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Service state of a vehicle this quarter. */
export function RagBadge({ rag }: { rag: "" | "g" | "a" | "r" }) {
  if (rag === "g") return <Badge tone="green">Serviced</Badge>;
  if (rag === "a") return <Badge tone="amber">To do</Badge>;
  if (rag === "r") return <Badge tone="red">Missed</Badge>;
  return null;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === "Active" ? "green" : status === "Pending Installation" ? "amber" : status === "Removed" ? "red" : "muted";
  return <Badge tone={tone}>{status === "Pending Installation" ? "Waiting for a device" : status}</Badge>;
}

export function StageBadge({ stage }: { stage: string | null }) {
  if (!stage) return null;
  const tone =
    stage === "Installed" ? "green" : stage === "Available" || stage === "Repaired" ? "blue" : stage === "Scrap" ? "red" : stage === "Allocated" ? "muted" : "amber";
  return <Badge tone={tone}>{stage}</Badge>;
}

/** "2026-12-24" → "24 Dec 2026". */
export function day(d: string | null | undefined) {
  if (!d) return "";
  const t = new Date(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The DriveSense pages this person may open on the phone. */
export function useDsPages() {
  const { me } = useDs();
  return new Set(me?.pages ?? []);
}
