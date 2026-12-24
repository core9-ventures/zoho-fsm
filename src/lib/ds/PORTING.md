# Porting ds-job (DriveSense service portal) into FSM

ds-job source (read only): `C:/Users/Kazim Raza/OneDrive - CORE9 VENTURES (PRIVATE) LIMITED/Documents/GitHub/ds_UL-portal`
(branch production). Set `DSJOB_ROOT` if your checkout is elsewhere.

## Folder layout

| ds-job                                 | FSM                                          |
| -------------------------------------- | -------------------------------------------- |
| `src/app/(dashboard)/<page>`           | `src/app/(dashboard)/ds/<page>` (URL `/ds/<page>`)  |
| `src/app/(print)/<page>`               | `src/app/(ds-print)/ds/<page>`               |
| `src/app/api/v1/<route>`               | `src/app/api/v1/ds/<route>`                  |
| `src/lib/<x>`                          | `src/lib/ds/<x>` (shim, see below)           |
| `src/modules/<m>`                      | `src/modules/ds/<m>`                         |
| `src/components/{domain,layout}/<x>`   | `src/components/ds/{domain,layout}/<x>`      |
| `src/components/{ui,data-table,forms}`, `coming-soon`, `confirm-dialog` | FSM's own (identical files, not copied) |

FSM's own pages, routes, `src/lib/*` and `src/components/*` are not touched. `src/types/next-auth.d.ts` is not
ported (FSM's covers the session). Login, sign-out and passwords are FSM's (`/login`, `/account`).

## Codemod: `tools/ds-port.mjs`

```
node tools/ds-port.mjs --module devices                    # src/modules/devices -> src/modules/ds/devices
node tools/ds-port.mjs --page devices                      # src/app/(dashboard)/devices -> src/app/(dashboard)/ds/devices
node tools/ds-port.mjs --print records --api billing       # print pages, API routes
node tools/ds-port.mjs --component domain/device-form.tsx  # one component
node tools/ds-port.mjs --rewrite src/modules/ds/devices    # re-apply rules in place
node tools/ds-port.mjs <ds-job path> <fsm path>            # anything else; add --dry to preview
```

An existing target file is skipped (hand fixes survive) unless `--force`. Every rule is idempotent; each change is
printed with its line. A line with `// ds-port: keep` (or the line after such a comment) is never rewritten: use it
when ported code imports FSM's own `@/lib/...` on purpose. Files in `src/lib/ds` keep their `@/lib/x` imports.

Rules (TypeScript AST, never inside comments):
- imports: `@/lib/x` → `@/lib/ds/x`, `@/components/x` → `@/components/ds/x` (except shared ui/data-table/forms),
  `@/modules/x` → `@/modules/ds/x`, `@/app/(dashboard)/` → `@/app/(dashboard)/ds/`, `@/app/(print)/` → `@/app/(ds-print)/ds/`;
- models: `<x>.record.<prismaMethod>` → `.serviceRecord`, `.client.` → `.customer.`, `.clientSetting.` → `.customerSetting.`;
  `import { Record } from "@prisma/client"` → `ServiceRecord as Record` (Client, ClientSetting likewise);
  `Prisma.RecordWhereInput` → `Prisma.ServiceRecordWhereInput`;
- `clientId` as a property name (object keys, type members, `.clientId`, destructuring, JSX props, "clientId" strings)
  → `customerId`; variables called `clientId` keep their name (`{ customerId: clientId }`);
- paths: strings starting with a ds page (`/fleet`, `/records/…`, `/dashboard` …) → `/ds/…`; `"/"` in
  href/redirect/router.push → `/ds`; `/api/v1/<billing|boards|exports|imports|reports|records|search|stream|assistant|admin|access-requests|brand>` → `/api/v1/ds/…`.
  `/account`, `/login`, `/api/session/end`, `/api/v1/attachments`, `/api/v1/health` stay FSM's.

## The shim (`src/lib/ds`)

- Re-exports of FSM (ds-job had plain copies): action-result, cors, errors, format, idempotency, money, pagination,
  password, rate-limit, storage, utils, validation; `tz` (+ `toClientTime`/`fromClientTime` aliases), `photo`
  (+ `uprightIfRotated`), `logger` (child of FSM's), `env` (FSM's env + CORE9_DOMAINS, ALLOWED_EMAIL_DOMAINS, ALLOWED_IPS).
- `auth.ts`: ds-job's exports on FSM's sign-in: `CurrentUser`, `ClientRef`, `getCurrentUser`, `requireUser`,
  `requireAccess`, `requirePage`, `dbFor`, `currentPathname`, `CLIENT_COOKIE`, `FLEET_COOKIE`, `FLEET_SEP`.
  `user.client = { id (Customer id), key (ds-job id "ul"), companyId, name, shortName, timeZone, currency }`
  (timeZone/currency come from the FSM company). Clients = Customers with `legacyId`. `user.fsm` = FSM's user.
  Role map (roles.ts `DS_ROLE_OF`): SUPER_ADMIN→SUPER_ADMIN, ADMIN→MASTER_ADMIN, DISPATCHER→STANDARD_USER,
  CUSTOMER→VIEWER, TECHNICIAN/GATE_STAFF→no access. Core9 staff = FSM Super Admin, or CORE9_DOMAINS email (never CUSTOMER).
  `mustChangePassword` is always false (FSM owns passwords).
- `db.ts` / `db-scope.ts`: ds-job's tenant extension on FSM's `prismaBase`. Context = `{ companyId, customerId, userId,
  fleets }`; FSM RLS settings + company scope on every model, `customerId` scope on ds tables, Device, Attachment,
  Invoice, AuditLog; Customer limited to the open client; soft delete; stamps; audit (entityType keeps ds-job names:
  Record, Client, ClientSetting); fleet limit done in Prisma (FSM has no fleet_access RLS). `tenantContext(user.client,
  userId, fleets)` takes the client ref (ds-job took a client id). `withAuditNote`, `systemDb`, `systemTx` as before.
- `clients.ts`: KNOWN_CLIENTS stays keyed by legacy id; every helper takes a ref, a legacy key, or a Customer id
  (`keyOf`). Prefer passing `user.client`. `client-access.ts` `fleetKey`/`fleetsOf` likewise ("ul:Primary").
- `devices-map.ts`: ds-job Device → FSM Device columns: `serial`→`deviceId`, `type`→`deviceType`, `sim`→`simNo`
  (`toDsDevice`, `fromDsDevice`, `DEVICE_FIELD`). FSM requires imei/simNo/deviceType: write "" when unknown.
- `layout-settings.ts`: `getLayout`/`getBrand` (read only) for the ds layout until modules/ds/admin exists.

## Mapping

| ds-job                      | FSM                                                   |
| --------------------------- | ----------------------------------------------------- |
| `Client` (id "ul")          | `Customer` (`legacyId` "ul", `shortName`)             |
| `Record` / `db.record`      | `ServiceRecord` / `db.serviceRecord`                  |
| `ClientSetting`             | `CustomerSetting` / `db.customerSetting`              |
| `clientId` on every table   | `customerId` + `companyId` (Core9's FSM company)      |
| `Device.serial/type/sim`    | `Device.deviceId/deviceType/simNo`                    |
| `DataSource` enum           | plain string ("LEGACY" / "PORTAL")                    |
| User roles                  | see role map above; `perms`, `clients`, `fleets` … are User columns |

## Step list for a module agent

1. Copy: `node tools/ds-port.mjs --module <m> --page <p> [--api …] [--component domain/<x>.tsx]`. Read the printout.
2. Fix imports the codemod could not: modules not ported yet (grep `DS-PORT(` for gaps others left for you).
3. Fix model/field names: creates need `companyId: user.client.companyId`; Device columns via `devices-map.ts`;
   `user.client.id` passed to clients.ts helpers → `user.client`; `tenantContext(id, …)` → `tenantContext(user.client, …)`;
   `@prisma/client` enums ds-job had (DataSource, Role) → strings / `@/lib/ds/roles`.
4. Wire the page under `/ds/<p>` (the ds layout, menu and page guard already know every NAV key; until a page exists
   the `[...slug]` catch-all shows "coming soon"). API routes go to `src/app/api/v1/ds/…`.
5. `npx tsc --noEmit -p .` and `npx eslint src/lib/ds src/components/ds src/modules/ds "src/app/(ds)" --quiet` clean.

Fleet (`modules/ds/fleet`, `modules/ds/vehicles`, `/ds/fleet…`) is the worked example.

## Known gaps (grep `DS-PORT(`)

- `components/ds/domain/restore-button.tsx`: record restore → records module.
- `modules/ds/vehicles/vehicles.service.ts`: delete without devices (devicesService.move) → devices module.
- Domain components not ported yet (they need other modules): admin-controls, billing-controls, board-editor, bulk-import,
  bulk-move, client-admin, device-form, drivesense-upload, fit-loan-button, integrations-admin, layout-editor,
  note-controls, paste-reader, record-form, repair-checklist, screen-tabs, user-editor, widget-dialog, widget-view,
  zoho-tickets. API routes: all but `stream`.
