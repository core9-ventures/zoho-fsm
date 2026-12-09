import { useEffect, useRef, useState } from "react";
import type { DeviceLookup } from "@/modules/devices/devices.schema";
import { VEHICLE_SEARCH_DELAY_MS } from "./use-vehicle-autofill";

/** A shorter Device ID would match too many devices. */
export const DEVICE_SEARCH_MIN_CHARS = 3;

export type DeviceSearchResult = { record: DeviceLookup | null; source: "server" | "phone" };

export type DeviceAutofill =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "found"; record: DeviceLookup; source: DeviceSearchResult["source"] }
  | { status: "none"; source: DeviceSearchResult["source"] }
  | { status: "error" };

/**
 * Looks up the Device ID in the device stock while it is typed, on the new-installation form (the stock fills SIM,
 * type and IMEI). Same timing as the vehicle search: it waits until the typing stops, `searching` is true until the
 * answer is in, and an answer for an ID that has since been changed is thrown away.
 */
export function useDeviceAutofill(opts: {
  enabled: boolean;
  deviceId: string;
  search: (deviceId: string) => Promise<DeviceSearchResult>;
  onFound: (record: DeviceLookup) => void;
}): DeviceAutofill {
  const [state, setState] = useState<DeviceAutofill>({ status: "idle" });
  const latest = useRef(opts);
  latest.current = opts;

  const key = opts.deviceId.trim().toLowerCase();
  const eligible = opts.enabled && key.length >= DEVICE_SEARCH_MIN_CHARS;

  useEffect(() => {
    if (!eligible) {
      setState({ status: "idle" });
      return;
    }
    let stale = false;
    setState({ status: "searching" });
    const timer = setTimeout(() => {
      latest.current
        .search(latest.current.deviceId.trim())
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
  }, [eligible, key]);

  return state;
}
