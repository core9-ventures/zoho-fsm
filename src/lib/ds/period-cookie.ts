import "server-only";
import { cookies } from "next/headers";
import type { SP } from "@/components/ds/domain/list-tools";
import { readPeriodCookie } from "@/modules/ds/fleet/period";

/** The page's search params, with the period the person last chose in any module when the address names none. */
export async function withSavedPeriod(params: SP): Promise<SP> {
  if (params.period) return params;
  const saved = readPeriodCookie((await cookies()).get("ds_period")?.value);
  if (!saved) return params;
  return {
    ...params,
    period: saved.period,
    ...(saved.from ? { from: saved.from } : {}),
    ...(saved.to ? { to: saved.to } : {}),
  };
}
