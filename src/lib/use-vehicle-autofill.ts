import { useEffect, useRef, useState } from "react";
import { compactVehicleNo, type VehicleLookup } from "@/modules/installations/installations.schema";

/** Wait this long after the last key before searching, so typing "LEX1234" is one search and not seven. */
export const VEHICLE_SEARCH_DELAY_MS = 500;
/** A shorter vehicle number would match too many records. */
export const VEHICLE_SEARCH_MIN_CHARS = 3;

export type VehicleSearchResult = { record: VehicleLookup | null; source: "server" | "phone" };

export type VehicleAutofill =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "found"; record: VehicleLookup; source: VehicleSearchResult["source"] }
  | { status: "none"; source: VehicleSearchResult["source"] }
  | { status: "error" };

/**
 * Looks up the earlier record of a vehicle while its number is typed, on forms where that record can fill the rest
 * (uninstallation and tampering). `searching` is true from the first key until the answer is in, so the form can hold
 * back saving. An answer for a number that has since been changed is thrown away.
 */
export function useVehicleAutofill(opts: {
  enabled: boolean;
  vehicleNo: string;
  search: (vehicleNo: string) => Promise<VehicleSearchResult>;
  onFound: (record: VehicleLookup) => void;
}): VehicleAutofill {
  const [state, setState] = useState<VehicleAutofill>({ status: "idle" });
  // The latest callbacks, without making the effect run again when the form re-renders.
  const latest = useRef(opts);
  latest.current = opts;

  const compact = compactVehicleNo(opts.vehicleNo);
  const eligible = opts.enabled && compact.length >= VEHICLE_SEARCH_MIN_CHARS;

  useEffect(() => {
    if (!eligible) {
      setState({ status: "idle" });
      return;
    }
    let stale = false;
    setState({ status: "searching" });
    const timer = setTimeout(() => {
      latest.current
        .search(latest.current.vehicleNo.trim())
        .then((res) => {
          if (stale) return;
          if (res.record) {
            setState({ status: "found", record: res.record, source: res.source });
            latest.current.onFound(res.record);
          } else {
            setState({ status: "none", source: res.source });
          }
        })
        .catch(() => {
          if (!stale) setState({ status: "error" });
        });
    }, VEHICLE_SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // Runs again only when the vehicle (ignoring case, spaces and dashes) or the type changes.
  }, [eligible, compact]);

  return state;
}
