import "server-only";
import { driveSenseConfigured, driveSenseSource } from "./nd.drivesense";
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
};
