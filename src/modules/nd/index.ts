/** Public API of the Non Dedicated (ND) module: vehicle test entries and the per-plant chat. */
export { ndService } from "./nd.service";
export * from "./nd.schema";
export { ndSource, ndSourceIsLive } from "./nd.data";
export { siteName, vehicleKey, type NdSite, type NdVehicle } from "./nd.source";
export { DriveSenseError } from "./nd.drivesense";
