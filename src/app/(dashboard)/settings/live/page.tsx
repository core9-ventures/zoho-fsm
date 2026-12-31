import type { Metadata } from "next";
import { FunctionButton } from "./function-button";
import { Badge } from "@/components/ui/badge";
import { requireBuiltinRole, requireUser } from "@/lib/auth";
import { formatIn } from "@/lib/ds/tz";
import { liveFunctionsService } from "@/modules/connections";

export const metadata: Metadata = { title: "Live functions" };

export default async function LiveFunctionsPage() {
  const user = await requireUser();
  requireBuiltinRole(user, ["ADMIN", "SUPER_ADMIN"]);
  const list = await liveFunctionsService.list(user);
  const running = list.filter((f) => !f.paused).length;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Live functions</h1>
        <p className="text-muted-foreground text-sm">
          Choose what runs, for all clients. {running} of {list.length} run now. A paused function reads and sends nothing, and what it saved before stays. Work that has already
          started is finished first.
        </p>
      </div>
      {[...new Set(list.map((f) => f.group))].map((group) => (
        <section key={group} className="space-y-2">
          <h2 className="font-semibold">{group}</h2>
          <ul className="bg-card divide-y rounded-xl border px-4">
            {list
              .filter((f) => f.group === group)
              .map((f) => (
                <li key={f.key} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {f.name}
                      <Badge
                        variant="outline"
                        className={
                          f.paused
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        }
                      >
                        {f.paused ? "Paused" : "On"}
                      </Badge>
                    </p>
                    <p className="text-muted-foreground text-sm">{f.what}</p>
                    {f.paused && (
                      <p className="text-muted-foreground text-xs">
                        Paused by {f.paused.by}, {formatIn(new Date(f.paused.at), "Asia/Karachi")}
                      </p>
                    )}
                  </div>
                  <FunctionButton id={f.key} name={f.name} paused={!!f.paused} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
