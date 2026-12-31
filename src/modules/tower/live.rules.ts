/** Live video of a vehicle's cameras: what both the page and the server need to know. */

/** The cameras as DriveSense names them. A vehicle often has only the first two. */
export const LIVE_CAMERAS = [
  { channel: 1, label: "Road (ADAS)" },
  { channel: 2, label: "Driver (DSM)" },
  { channel: 3, label: "Back" },
  { channel: 4, label: "Intrusion" },
] as const;

/** A video uses the SIM data that the alerts need too, so it stops by itself after this long. */
export const LIVE_MINUTES = 3;
/** Videos one person can have open at the same time: the cameras of one vehicle. */
export const LIVE_PER_USER = 4;
/** Videos open at the same time for everybody together. */
export const LIVE_FOR_ALL = 16;

/** The address the player opens. The video comes through FieldServe, so the browser never sees Hetu's own address. */
export const liveVideoPath = (vehicleId: string, channel: number) => `/api/v1/tower/live/${encodeURIComponent(vehicleId)}?channel=${channel}`;
