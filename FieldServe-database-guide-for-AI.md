# FieldServe database: guide for the local AI model

This guide describes the FieldServe database so the AI model can answer questions with correct SQL. Access is **read-only**.

## 1. Basics

- **Database:** PostgreSQL. All tables are in the `public` schema.
- **What FieldServe is:** a field service app for Core9 (DriveSense). It covers customers, service requests, work orders (jobs), technician visits, vehicle device installations, device stock, estimates, invoices, and the ND module (Nestlé Non-Dedicated vehicle tests and plant chat).
- **Limits on this account:**
  - Only `SELECT` works.
  - A query stops after 30 seconds.
  - At most 5 connections at once.
- **Hidden from this account:** password hashes and login tokens. In the `User` table only the columns listed below can be read.

## 2. Rules for writing SQL (give these to the model)

1. **Quote every table and column name.** They are case-sensitive, CamelCase: `SELECT "vehicleNo", "createdAt" FROM "Installation"`. Without quotes PostgreSQL looks for lowercase names and fails.
2. **Several companies share the database.** Most tables have `"companyId"`. When a question is about one company, filter by it, and never mix companies in one answer unless asked.
3. **Soft delete.** Rows are not removed; they get a `"deletedAt"` time. Add `"deletedAt" IS NULL` on tables that have this column, unless deleted rows are asked for.
4. **Times are UTC** (`timestamptz`). Show Pakistan time with `"createdAt" AT TIME ZONE 'Asia/Karachi'`. Turn "today" or "this month" into Pakistan-time ranges.
5. **IDs are text** (cuid strings), not numbers. Join on them as text.
6. **Status and type columns** use the fixed values in section 4. Match them exactly, in capitals.
7. **Always add `LIMIT`** (for example `LIMIT 200`) to lists. Use `COUNT(*)` for "how many" questions instead of fetching rows.
8. **Only `SELECT`.** Reject any other statement before it reaches the database.
9. **Files are not in the database.** `Attachment` holds only the file name, type and owner; the photos, videos and voice notes themselves are stored on the server's disk.

## 3. How the main tables connect

- `Company`: one row per company (tenant). Almost everything has `"companyId"` pointing here.
- `User`: people who sign in. `role` says what they are (admin, dispatcher, technician, gate staff…). `"customRoleId"` → `CustomRole` for custom rights.
- `Customer` → `ServiceAddress` (their sites) → `Asset` (vehicles and equipment at a site). `Project` groups work for a customer.
- `ServiceRequest` (a request for work) → `Estimate` (a quote, with `EstimateLine`) → `WorkOrder` (the job).
- `WorkOrder`: the job.
  - **Lines and notes:** `WorkOrderLine` (parts and services), `WorkOrderNote`.
  - **History and visits:** `WorkOrderStatusChange` (status history), `Appointment` (scheduled visits of a technician), `TimeSheet` (time worked).
  - **On-site records:** `WorkOrderServiceForm` (the visit form), `WorkOrderIssue` (problems found), `WorkOrderChecklistItem` (ticked checks, from `ChecklistTemplate` and `ChecklistTemplateItem`).
- `Invoice` (with `InvoiceLine`) → `Payment`.
- `ServiceItem`: the catalog of services and parts with prices.
- `MaintenancePlan`: repeat jobs (weekly, monthly, quarterly, yearly).
- `Installation`: a vehicle tracking device job, holding the vehicle number, device, SIM, customer, city, checklist and status. Its kinds include new installation, uninstallation, removal and tampering.
- `Device`: device stock (serial/IMEI, status, where it is). `DeviceOption`: drop-down values such as device models.
- `TechnicianLocation`: GPS points sent by technicians' phones.
- `Attachment`: files linked to a record by `"entityType"` + `"entityId"` (for example a work order, an installation or an ND entry).
- **ND module:**
  - `NdEntry`: a vehicle test at a Nestlé plant (`site`). `"testStatus"` is WAITING, OK, NOT_OK or ESCALATED; `checks` (JSON) holds each check's result; `attempts` counts the tries.
  - `NdMessage`: the plant chat. `"authorKind"` is GATE, TEAM or BOT; `"entryId"` links a message to its test.
  - `NdMessageRead`: who read which message. `NdTestConfig`: the test settings.
- `AuditLog`: who changed what, with before and after values.
- `Notification`, `NumberSequence`: internal (notifications, and the counters behind job and invoice numbers).

## 4. Fixed values (enums)

- **Role**: SUPER_ADMIN, ADMIN, DISPATCHER, TECHNICIAN, CUSTOMER, GATE_STAFF
- **CustomerType**: INDIVIDUAL, BUSINESS
- **AssetStatus**: ACTIVE, IN_REPAIR, RETIRED
- **ServiceItemType**: SERVICE, PART
- **Priority**: HIGH, MEDIUM, LOW
- **ServiceRequestStatus**: NEW, ESTIMATED, CONVERTED, CANCELLED
- **EstimateStatus**: DRAFT, SENT, APPROVED, REJECTED
- **WorkOrderStatus**: NEW, SCHEDULED, DISPATCHED, IN_PROGRESS, ON_HOLD, COMPLETED, CLOSED, CANCELLED
- **AppointmentStatus**: SCHEDULED, EN_ROUTE, ON_SITE, COMPLETED, CANCELLED
- **AttachmentKind**: PHOTO, VIDEO, AUDIO, SIGNATURE, DOCUMENT
- **EvidencePhase**: BEFORE, AFTER
- **IssueStatus**: FOUND, FIXED, FOLLOW_UP
- **InvoiceStatus**: DRAFT, SENT, PARTIALLY_PAID, PAID, OVERDUE, VOID
- **PaymentMethod**: CASH, CARD, BANK_TRANSFER, ONLINE
- **MaintenanceFrequency**: WEEKLY, MONTHLY, QUARTERLY, YEARLY

Some status columns are plain text, not enums: for example `Installation.status` and `NdEntry."testStatus"`. When unsure, check the values first: `SELECT DISTINCT status FROM "Installation" LIMIT 50`.

## 5. Tables and columns

Generated from FieldServe's schema. The type after each column is the app type: `String` = text, `Int` = integer, `Decimal` = numeric, `DateTime` = timestamptz (UTC), `Json` = jsonb, `[]` = array, `?` = can be empty (NULL). Links between tables are the columns ending in `Id`.

**Company**: `id` (String), `name` (String), `email` (String?), `phone` (String?), `address` (String?), `timeZone` (String), `currency` (String), `taxPercent` (Decimal), `logoUrl` (String?), `requireSignatureOnComplete` (Boolean), `isActive` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**CustomRole**: `id` (String), `companyId` (String), `name` (String), `description` (String?), `baseRole` (Role), `permissions` (Json), `createdAt` (DateTime), `updatedAt` (DateTime)

**User**: `id` (String), `companyId` (String?), `fullName` (String), `email` (String), `role` (Role), `isActive` (Boolean), `createdAt` (DateTime)

**TechnicianProfile**: `id` (String), `companyId` (String), `userId` (String), `skills` (String[]), `hourlyRate` (Decimal), `workStart` (String), `workEnd` (String), `workingDays` (String[]), `color` (String), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Customer**: `id` (String), `companyId` (String), `type` (CustomerType), `name` (String), `email` (String?), `phone` (String?), `notes` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Project**: `id` (String), `companyId` (String), `customerId` (String), `name` (String), `description` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**ServiceAddress**: `id` (String), `companyId` (String), `customerId` (String), `projectId` (String?), `label` (String?), `addressLine` (String), `city` (String?), `state` (String?), `postalCode` (String?), `country` (String?), `latitude` (Decimal?), `longitude` (Decimal?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Asset**: `id` (String), `companyId` (String), `customerId` (String), `addressId` (String?), `name` (String), `category` (String?), `brand` (String?), `model` (String?), `serialNo` (String?), `imei` (String?), `installDate` (DateTime?), `warrantyEndDate` (DateTime?), `status` (AssetStatus), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**ServiceItem**: `id` (String), `companyId` (String), `name` (String), `type` (ServiceItemType), `sku` (String?), `unitPrice` (Decimal), `taxPercent` (Decimal), `stockQty` (Decimal?), `isActive` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**ServiceRequest**: `id` (String), `companyId` (String), `number` (String), `customerId` (String), `addressId` (String?), `assetId` (String?), `title` (String), `description` (String?), `priority` (Priority), `source` (String), `category` (String?), `zohoTicket` (String?), `contactName` (String?), `contactPhone` (String?), `contactEmail` (String?), `preferredAt` (DateTime?), `status` (ServiceRequestStatus), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Estimate**: `id` (String), `companyId` (String), `number` (String), `requestId` (String?), `customerId` (String), `addressId` (String?), `status` (EstimateStatus), `subTotal` (Decimal), `tax` (Decimal), `discount` (Decimal), `total` (Decimal), `validUntil` (DateTime?), `notes` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**EstimateLine**: `id` (String), `companyId` (String), `estimateId` (String), `serviceItemId` (String?), `description` (String), `qty` (Decimal), `unitPrice` (Decimal), `taxPercent` (Decimal), `lineTotal` (Decimal), `sortOrder` (Int), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**WorkOrder**: `id` (String), `companyId` (String), `number` (String), `customerId` (String), `addressId` (String?), `assetId` (String?), `requestId` (String?), `estimateId` (String?), `maintenancePlanId` (String?), `title` (String), `description` (String?), `zohoTicket` (String?), `purchaseOrder` (String?), `hasTempSensor` (Boolean), `priority` (Priority), `status` (WorkOrderStatus), `dueDate` (DateTime?), `completedAt` (DateTime?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**WorkOrderLine**: `id` (String), `companyId` (String), `workOrderId` (String), `serviceItemId` (String?), `description` (String), `qty` (Decimal), `unitPrice` (Decimal), `taxPercent` (Decimal), `lineTotal` (Decimal), `sortOrder` (Int), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**WorkOrderNote**: `id` (String), `companyId` (String), `workOrderId` (String), `text` (String), `isInternal` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**ChecklistTemplate**: `id` (String), `companyId` (String), `name` (String), `isActive` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**ChecklistTemplateItem**: `id` (String), `companyId` (String), `templateId` (String), `text` (String), `sortOrder` (Int), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**WorkOrderChecklistItem**: `id` (String), `companyId` (String), `workOrderId` (String), `text` (String), `sortOrder` (Int), `isDone` (Boolean), `doneById` (String?), `doneAt` (DateTime?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Appointment**: `id` (String), `companyId` (String), `workOrderId` (String), `technicianId` (String), `scheduledStart` (DateTime), `scheduledEnd` (DateTime), `status` (AppointmentStatus), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**TimeSheet**: `id` (String), `companyId` (String), `appointmentId` (String), `technicianId` (String), `checkInAt` (DateTime), `checkInLat` (Decimal?), `checkInLng` (Decimal?), `checkOutAt` (DateTime?), `checkOutLat` (Decimal?), `checkOutLng` (Decimal?), `durationMinutes` (Int?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Attachment**: `id` (String), `companyId` (String), `entityType` (String), `entityId` (String), `fileName` (String), `storageKey` (String), `thumbKey` (String?), `contentType` (String?), `sizeBytes` (Int?), `kind` (AttachmentKind), `phase` (EvidencePhase?), `slot` (String?), `issueId` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**WorkOrderServiceForm**: `id` (String), `companyId` (String), `workOrderId` (String), `vehicleNumber` (String?), `simNumber` (String?), `driverName` (String?), `driverMobile` (String?), `visitTypes` (String[]), `visitReasons` (String[]), `visitReasonOther` (String?), `checks` (Json), `firmwareNumber` (String?), `workDone` (String[]), `workDoneOther` (String?), `replaced` (Json), `finalResult` (String?), `notResolvedReason` (String?), `finalRemarks` (String?), `clientPersonName` (String?), `clientPersonMobile` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**WorkOrderIssue**: `id` (String), `companyId` (String), `workOrderId` (String), `title` (String), `details` (String?), `status` (IssueStatus), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**TechnicianLocation**: `id` (String), `companyId` (String), `technicianId` (String), `latitude` (Decimal), `longitude` (Decimal), `speed` (Decimal?), `heading` (Decimal?), `accuracy` (Decimal?), `recordedAt` (DateTime), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Invoice**: `id` (String), `companyId` (String), `number` (String), `workOrderId` (String?), `customerId` (String), `status` (InvoiceStatus), `subTotal` (Decimal), `tax` (Decimal), `discount` (Decimal), `total` (Decimal), `amountPaid` (Decimal), `issueDate` (DateTime), `dueDate` (DateTime?), `notes` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**InvoiceLine**: `id` (String), `companyId` (String), `invoiceId` (String), `serviceItemId` (String?), `description` (String), `qty` (Decimal), `unitPrice` (Decimal), `taxPercent` (Decimal), `lineTotal` (Decimal), `sortOrder` (Int), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Payment**: `id` (String), `companyId` (String), `invoiceId` (String), `amount` (Decimal), `method` (PaymentMethod), `reference` (String?), `paidAt` (DateTime), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**MaintenancePlan**: `id` (String), `companyId` (String), `customerId` (String), `assetId` (String?), `addressId` (String?), `title` (String), `description` (String?), `frequency` (MaintenanceFrequency), `intervalCount` (Int), `leadDays` (Int), `startDate` (DateTime), `nextDueDate` (DateTime), `endDate` (DateTime?), `templateLines` (Json?), `checklistTemplateId` (String?), `priority` (Priority), `isActive` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Notification**: `id` (String), `companyId` (String), `userId` (String), `title` (String), `body` (String?), `link` (String?), `isRead` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**AuditLog**: `id` (String), `companyId` (String?), `entityType` (String), `entityId` (String), `action` (String), `before` (Json?), `after` (Json?), `userId` (String?), `createdAt` (DateTime)

**NumberSequence**: `companyId` (String), `entityType` (String), `last` (Int)

**WorkOrderStatusChange**: `id` (String), `companyId` (String), `workOrderId` (String), `fromStatus` (WorkOrderStatus?), `toStatus` (WorkOrderStatus), `reason` (String?), `changedById` (String?), `createdAt` (DateTime)

**Installation**: `id` (String), `companyId` (String), `customerId` (String?), `vehicleNo` (String), `deviceId` (String), `simNo` (String?), `imei` (String?), `clientApprovedBy` (String?), `city` (String?), `installDate` (DateTime), `location` (String), `latitude` (Decimal?), `longitude` (Decimal?), `deviceType` (String), `deviceBrand` (String), `kind` (String), `hasTempSensor` (Boolean), `checklist` (String[]), `notes` (String?), `status` (String), `holdReason` (String?), `holdBy` (String?), `holdAt` (DateTime?), `fillLatitude` (Decimal?), `fillLongitude` (Decimal?), `fillAccuracy` (Int?), `fillAt` (DateTime?), `fillHistory` (Json), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**Device**: `id` (String), `companyId` (String), `deviceId` (String), `simNo` (String), `deviceType` (String), `imei` (String), `status` (String), `installationId` (String?), `assetId` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**DeviceOption**: `id` (String), `companyId` (String), `group` (String), `name` (String), `sortOrder` (Int), `isActive` (Boolean), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**NdEntry**: `id` (String), `companyId` (String), `site` (String), `vehicleNo` (String), `transporter` (String?), `deviceId` (String?), `note` (String?), `testStatus` (String), `checks` (Json), `result` (String?), `attempts` (Int), `testedAt` (DateTime?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**NdMessageRead**: `id` (String), `companyId` (String), `messageId` (String), `userId` (String), `userName` (String), `readAt` (DateTime)

**NdMessage**: `id` (String), `companyId` (String), `site` (String), `authorKind` (String), `authorName` (String), `body` (String), `entryId` (String?), `replyToId` (String?), `deletedByName` (String?), `createdAt` (DateTime), `createdById` (String?), `updatedAt` (DateTime), `updatedById` (String?), `deletedAt` (DateTime?)

**NdTestConfig**: `id` (String), `companyId` (String), `maxTries` (Int), `windowMinutes` (Int), `autoRetries` (Int), `autoRetrySeconds` (Int), `autoRetryMessages` (Boolean), `checks` (Json), `updatedAt` (DateTime), `updatedById` (String?)


To see the live columns of any table:

```sql
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'Installation'
ORDER BY ordinal_position;
```

## 6. Example queries

```sql
-- Work orders by status for one company
SELECT status, COUNT(*) FROM "WorkOrder"
WHERE "companyId" = $1 AND "deletedAt" IS NULL
GROUP BY status;

-- Installations done this month (Pakistan time)
SELECT "vehicleNo", "deviceId", status, "createdAt" AT TIME ZONE 'Asia/Karachi' AS created_pk
FROM "Installation"
WHERE "deletedAt" IS NULL
  AND "createdAt" >= date_trunc('month', now() AT TIME ZONE 'Asia/Karachi') AT TIME ZONE 'Asia/Karachi'
ORDER BY "createdAt" DESC
LIMIT 200;

-- ND vehicle tests today, by plant and result
SELECT site, "testStatus", COUNT(*) FROM "NdEntry"
WHERE "createdAt" >= date_trunc('day', now() AT TIME ZONE 'Asia/Karachi') AT TIME ZONE 'Asia/Karachi'
GROUP BY site, "testStatus"
ORDER BY site;

-- A work order with its customer and technician visits
SELECT w.number, w.status, c.name AS customer, u."fullName" AS technician, a."scheduledStart"
FROM "WorkOrder" w
JOIN "Customer" c ON c.id = w."customerId"
LEFT JOIN "Appointment" a ON a."workOrderId" = w.id
LEFT JOIN "User" u ON u.id = a."technicianId"
WHERE w."deletedAt" IS NULL
LIMIT 50;
```

Column names in the examples follow section 5. Check them there if a query fails.

## 7. Data protection

- The data includes customer names, phone numbers and addresses, technician GPS locations, chat messages and photos' details. **Keep it on our machines:** don't send it to any online AI service or outside API.
- Don't store copies of the data outside the AI machine, and don't log full query results.
- Don't share the database password, and don't put it in code that goes to Git.
