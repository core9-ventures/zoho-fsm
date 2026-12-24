/** Public API of the fleet module (server side). Pure rules and constants can also be imported from ./derive. */
export { loadFleet, type Fleet, type DerivedRecord, type DerivedVehicle, type TamperCase } from "./fleet.service";
export { vehicleLife, evidenceFor, type LifeEvent } from "./fleet.history";
export { dashboardContext, sortEntries, type DashboardContext } from "./dashboard";
export { otherClientWith } from "./elsewhere";
