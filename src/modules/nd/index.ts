/** Public API of the Non Dedicated (ND) module: vehicle test entries and the per-plant chat. */
export { ndService } from "./nd.service";
export { checkFixedDevices, ndFixedService } from "./nd.fixed.service";
export { checkInstalledVehicles, ndIdleService } from "./nd.idle.service";
export * from "./nd.fixed";
export * from "./nd.idle";
export * from "./nd.schema";
export { ndSource, ndSourceIsLive } from "./nd.data";
export { siteName, vehicleKey, type NdSite, type NdVehicle } from "./nd.source";
export { DriveSenseError, hetuToken, signInToDriveSense } from "./nd.drivesense";
export { createHetuClient, HetuError } from "./nd.hetu";
