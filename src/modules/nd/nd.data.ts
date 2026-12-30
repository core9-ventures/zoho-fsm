import "server-only";
import { driveSenseAlerts, driveSenseConfigured, driveSenseSource, driveSenseTamper } from "./nd.drivesense";
import { dummySource } from "./nd.source";

/**
 * Where the ND dropdowns come from: DriveSense when DRIVESENSE_API_URL, DRIVESENSE_USERNAME and DRIVESENSE_PASSWORD
 * are set, otherwise the dummy data. The tests always use the dummy data.
 */
export const ndSourceIsLive = () => driveSenseConfigured();

export const ndSource = {
  sites: () => (driveSenseConfigured() ? driveSenseSource.sites() : dummySource.sites()),
  vehicles: (site?: string) => (driveSenseConfigured() ? driveSenseSource.vehicles(site) : dummySource.vehicles(site)),
  vehicle: (vehicleNo: string) =>
    driveSenseConfigured() ? driveSenseSource.vehicle(vehicleNo) : dummySource.vehicle(vehicleNo),
  transporters: () => (driveSenseConfigured() ? driveSenseSource.transporters() : dummySource.transporters()),
  /** Vehicles on a trip in progress (Tamper watch). */
  runningVehicles: (site?: string) =>
    driveSenseConfigured() ? driveSenseSource.runningVehicles(site) : dummySource.runningVehicles(site),
  /**
   * Alerts of these types on these vehicles since `since` (Pakistan time "YYYY-MM-DD HH:mm:ss"). With `until` it reads
   * history: then a missing part of the answer is an error, because nobody would notice it later.
   */
  alertList: (vehicleNos: string[], alarmTypes: string[], since: string, until?: string) =>
    driveSenseConfigured() ? driveSenseTamper.alertList(vehicleNos, alarmTypes, since, until) : dummySource.tamperAlerts(vehicleNos, alarmTypes),
  /** The newest alert of these types per vehicle since `since` (keyed by vehicleKey; missing = no alert). */
  latestAlerts: (vehicleNos: string[], alarmTypes: string[], since: string) =>
    driveSenseConfigured() ? driveSenseTamper.latestAlerts(vehicleNos, alarmTypes, since) : dummySource.latestAlerts(vehicleNos),
  /** When each vehicle last sent a position (keyed by vehicleKey; missing = unknown). */
  lastPositions: (vehicleNos: string[]) =>
    driveSenseConfigured() ? driveSenseTamper.lastPositions(vehicleNos) : dummySource.lastPositions(vehicleNos),
  /** When each permanent device was last online (keyed by vehicleKey), with "no answer" kept apart. */
  deviceReadings: (vehicleNos: string[]) =>
    driveSenseConfigured() ? driveSenseTamper.deviceReadings(vehicleNos) : dummySource.deviceReadings(vehicleNos),
  /** Every trip that started in this period (vehicle, device, plant and time). Throws when any part cannot be read. */
  tripsStarted: (from: Date, to: Date) => (driveSenseConfigured() ? driveSenseSource.tripsStarted(from, to) : dummySource.tripsStarted(from, to)),
  /** The vehicle a device is on (null: on none; undefined: no answer). */
  plateOfDevice: async (deviceId: string): Promise<string | null | undefined> =>
    driveSenseConfigured() ? driveSenseAlerts.plateOfDevice(deviceId) : dummySource.plateOfDevice(deviceId),
};
