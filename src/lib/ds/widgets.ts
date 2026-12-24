/**
 * The dashboard's ready-made tiles (legacy builder.js LIB), by key. Users › "Widgets they see" hides any of them, and
 * any widget on a shared screen, for one person (legacy hidden widgets), on the server.
 */
export const DASH_TILES: { key: string; label: string }[] = [
  { key: "k_total", label: "Total fleet" },
  { key: "k_active", label: "Active fleet" },
  { key: "k_outside", label: "Vehicles not in device register" },
  { key: "k_pending", label: "Vehicles waiting for a device" },
  { key: "k_notyet", label: "Not yet serviced" },
  { key: "k_installed", label: "Installed devices" },
  { key: "k_coiling", label: "Back camera wire coiling done" },
  { key: "k_stock", label: "Devices in inventory" },
  { key: "k_repair", label: "Devices under repair" },
  { key: "k_await", label: "Devices awaiting repair" },
  { key: "k_instm", label: "New installations this month" },
  { key: "k_svcq", label: "Serviced this quarter" },
  { key: "k_redoq", label: "Redo visits this quarter" },
  { key: "k_overdue", label: "Missed last quarter" },
  { key: "k_tamper", label: "Tampering cases" },
  { key: "k_backlog", label: "Installation backlog" },
  { key: "k_avail", label: "Devices ready to install" },
];
