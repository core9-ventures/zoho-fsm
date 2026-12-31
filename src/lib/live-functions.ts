/** Everything this app does by itself or live, that can be paused on Settings, Live functions. */
export const LIVE_FUNCTIONS = [
  { group: "Uses the SIM data of the vehicles", key: "live-video", name: "Live video", what: "People can watch the cameras of a vehicle on Control tower, Live video." },
  { group: "Uses the SIM data of the vehicles", key: "bot-live", name: "Live pictures for the bots", what: "The camera bot and the driver shift bot take pictures from the live cameras. Paused: they use only the pictures of the alerts." },
  { group: "Control tower", key: "tower-read", name: "Vehicle health and safety alerts", what: "Reads the last online time and the alerts of every vehicle, every hour." },
  { group: "Control tower", key: "trends-read", name: "Trend analysis", what: "Counts the alerts of each day, every hour." },
  { group: "Control tower", key: "camera-check", name: "Camera bot", what: "Checks the angle and the lens of every camera with the AI, once a day." },
  { group: "Control tower", key: "shift-check", name: "Driver shift bot", what: "Reads the driving time of the Primary vehicles and compares the drivers, every 10 minutes." },
  { group: "Data from other systems", key: "vehicle-sync", name: "Vehicles and devices from DriveSense", what: "Keeps the vehicle register and the devices up to date." },
  { group: "Data from other systems", key: "zoho-sync", name: "Tickets from Zoho Desk", what: "Reads new and changed tickets." },
  { group: "Data from other systems", key: "jobtracker-sync", name: "Jobs from the Job Tracker", what: "Reads the jobs of its Excel export." },
  { group: "Service", key: "nd-device-check", name: "Non Dedicated device recovery", what: "Checks the fixed devices every hour and opens repair and removal tasks." },
  { group: "Service", key: "report-emails", name: "Scheduled emails", what: "Sends the reports that are due." },
  { group: "Service", key: "company-daily", name: "Daily service run", what: "Makes the maintenance jobs that are due and sends invoice reminders, every morning at 06:00." },
] as const;
export type LiveFunctionKey = (typeof LIVE_FUNCTIONS)[number]["key"];
export const liveFunction = (key: string) => LIVE_FUNCTIONS.find((f) => f.key === key);
