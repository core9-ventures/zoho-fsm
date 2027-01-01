/** Public API of the integrations module: Job Tracker import and Zoho Desk tampering reports. */
export { addCompany, companiesOf, importJobTracker, buildRecords, readExport, COMPANIES, type JobTrackerSummary } from "./jobtracker";
export {
  syncZoho,
  zohoEnabled,
  reportsFrom,
  repId,
  plateOf,
  partsOf,
  categoryOf,
  ZOHO_DCS,
  type TicketCategory,
  type ZohoSummary,
} from "./zoho";
export { connectZoho, chooseZohoOrg, disconnectZoho, zohoConnection, zohoCreds } from "./zoho-connect";
export { hetuAccounts, hetuRead, hetuSettings } from "./hetu-sql";
export { clientHetuToken } from "./hetu-clients";
export { checkWithHetu } from "./hetu-check";
export {
  integrationStatus,
  startIntegrationJobs,
  pullJobTracker,
  runZohoSync,
  runHetuSync,
  jobsClient,
} from "./integrations.service";
