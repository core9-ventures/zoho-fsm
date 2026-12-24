-- DriveSense service portal (ds-job) merge: 15 new tables and new columns on 7 existing ones.

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "category" TEXT,
ADD COLUMN     "customerId" TEXT,
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "byName" TEXT,
ADD COLUMN     "changes" JSONB,
ADD COLUMN     "customerId" TEXT,
ADD COLUMN     "device" TEXT,
ADD COLUMN     "label" TEXT,
ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "legacyId" TEXT,
ADD COLUMN     "shortName" TEXT;

-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "customerId" TEXT,
ADD COLUMN     "deviceStatus" TEXT,
ADD COLUMN     "extra" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "fromStore" TEXT,
ADD COLUMN     "hw" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "installedOn" TEXT,
ADD COLUMN     "legacyId" TEXT,
ADD COLUMN     "location" TEXT,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "ownership" TEXT,
ADD COLUMN     "purchaseDate" DATE,
ADD COLUMN     "repairVendor" TEXT,
ADD COLUMN     "source" TEXT,
ADD COLUMN     "stage" TEXT,
ADD COLUMN     "store" TEXT,
ADD COLUMN     "supplier" TEXT,
ADD COLUMN     "unconfirmed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "vid" TEXT,
ADD COLUMN     "warrantyUntil" DATE;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "currency" TEXT,
ADD COLUMN     "extra" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "historical" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kind" TEXT,
ADD COLUMN     "pdfAttachmentId" TEXT,
ADD COLUMN     "period" TEXT,
ADD COLUMN     "scope" TEXT,
ADD COLUMN     "sent" TEXT;

-- AlterTable
ALTER TABLE "InvoiceLine" ADD COLUMN     "date" DATE,
ADD COLUMN     "fleet" TEXT,
ADD COLUMN     "plate" TEXT,
ADD COLUMN     "recordCode" TEXT,
ADD COLUMN     "transporter" TEXT,
ADD COLUMN     "type" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "clients" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "failedLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "fleets" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hiddenFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hiddenPages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hiddenWidgets" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "legacyId" TEXT,
ADD COLUMN     "lockedUntil" TIMESTAMPTZ(3),
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "passwordChangedAt" TIMESTAMPTZ(3),
ADD COLUMN     "perms" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "permsCustom" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "roleTitle" TEXT,
ADD COLUMN     "transporters" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "username" TEXT;

-- CreateTable
CREATE TABLE "CustomerSetting" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CustomerSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transporter" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "region" TEXT,
    "contact" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Transporter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "plate" TEXT NOT NULL,
    "fleet" TEXT,
    "transporter" TEXT,
    "region" TEXT,
    "city" TEXT,
    "vehicleType" TEXT,
    "make" TEXT,
    "model" TEXT,
    "year" TEXT,
    "sim" TEXT,
    "device" TEXT,
    "deviceModel" TEXT,
    "remarks" TEXT,
    "status" TEXT,
    "hw" JSONB NOT NULL DEFAULT '{}',
    "hwSet" JSONB NOT NULL DEFAULT '{}',
    "backRedo" TEXT,
    "installDate" DATE,
    "inRegister" BOOLEAN NOT NULL DEFAULT false,
    "created" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "archivedReason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'PORTAL',
    "extra" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceMove" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "byName" TEXT,
    "serial" TEXT NOT NULL,
    "from" TEXT,
    "to" TEXT,
    "vid" TEXT,
    "reason" TEXT,
    "vendor" TEXT,
    "location" TEXT,
    "recordCode" TEXT,
    "batch" TEXT,
    "event" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DeviceMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LifecycleEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "serial" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "event" TEXT NOT NULL,
    "vid" TEXT,
    "src" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "LifecycleEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRecord" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "workOrderId" TEXT,
    "code" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "vid" TEXT,
    "plate" TEXT,
    "date" DATE,
    "time" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "techName" TEXT,
    "po" TEXT,
    "device" TEXT,
    "deviceModel" TEXT,
    "newDevice" TEXT,
    "removeTo" TEXT,
    "leaving" BOOLEAN NOT NULL DEFAULT false,
    "imei" TEXT,
    "mount" TEXT,
    "location" TEXT,
    "tampering" TEXT[],
    "checks" JSONB NOT NULL DEFAULT '{}',
    "hwCheck" JSONB NOT NULL DEFAULT '{}',
    "links" JSONB NOT NULL DEFAULT '{}',
    "gps" JSONB,
    "sig" JSONB,
    "media" JSONB,
    "validation" JSONB,
    "notes" TEXT,
    "src" TEXT,
    "source" TEXT NOT NULL DEFAULT 'PORTAL',
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "archivedReason" TEXT,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "dupOf" TEXT,
    "needsVerify" BOOLEAN NOT NULL DEFAULT false,
    "draftBy" TEXT,
    "pastedFrom" TEXT,
    "chatText" TEXT,
    "invoiceId" TEXT,
    "billing" JSONB,
    "correction" JSONB,
    "corrections" JSONB NOT NULL DEFAULT '[]',
    "submittedAt" TIMESTAMPTZ(3),
    "submittedBy" TEXT,
    "sdfAttachmentId" TEXT,
    "extra" JSONB NOT NULL DEFAULT '{}',
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ServiceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "closed" DATE,
    "status" TEXT NOT NULL,
    "plate" TEXT,
    "vid" TEXT,
    "tampering" TEXT[],
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Tampering',
    "parent" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataCheck" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "plate" TEXT,
    "vid" TEXT,
    "detail" TEXT,
    "severity" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DataCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Correction" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "recordCode" TEXT NOT NULL,
    "plate" TEXT,
    "type" TEXT,
    "reason" TEXT NOT NULL,
    "byName" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "decision" TEXT,
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Correction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryNote" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "recordCodes" TEXT[],
    "vids" TEXT[],
    "files" TEXT[],
    "width" INTEGER,
    "height" INTEGER,
    "kind" TEXT NOT NULL DEFAULT 'Delivery note',
    "byName" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DeliveryNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Board" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ownerId" TEXT,
    "widgets" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Board_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dataset" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "file" TEXT,
    "cols" JSONB NOT NULL,
    "rows" JSONB NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Dataset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "username" TEXT NOT NULL,
    "ip" TEXT,
    "ok" BOOLEAN NOT NULL,
    "note" TEXT,

    CONSTRAINT "LoginLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "decidedAt" TIMESTAMPTZ(3),
    "decidedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffName" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "StaffName_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerSetting_companyId_idx" ON "CustomerSetting"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerSetting_customerId_key_key" ON "CustomerSetting"("customerId", "key");

-- CreateIndex
CREATE INDEX "Transporter_companyId_idx" ON "Transporter"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "Transporter_customerId_name_key" ON "Transporter"("customerId", "name");

-- CreateIndex
CREATE INDEX "Vehicle_companyId_plate_idx" ON "Vehicle"("companyId", "plate");

-- CreateIndex
CREATE INDEX "Vehicle_customerId_transporter_idx" ON "Vehicle"("customerId", "transporter");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_customerId_code_key" ON "Vehicle"("customerId", "code");

-- CreateIndex
CREATE INDEX "DeviceMove_customerId_serial_idx" ON "DeviceMove"("customerId", "serial");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceMove_customerId_code_key" ON "DeviceMove"("customerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "LifecycleEvent_customerId_serial_date_event_key" ON "LifecycleEvent"("customerId", "serial", "date", "event");

-- CreateIndex
CREATE INDEX "ServiceRecord_customerId_vid_idx" ON "ServiceRecord"("customerId", "vid");

-- CreateIndex
CREATE INDEX "ServiceRecord_customerId_date_idx" ON "ServiceRecord"("customerId", "date");

-- CreateIndex
CREATE INDEX "ServiceRecord_customerId_invoiceId_idx" ON "ServiceRecord"("customerId", "invoiceId");

-- CreateIndex
CREATE INDEX "ServiceRecord_companyId_workOrderId_idx" ON "ServiceRecord"("companyId", "workOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRecord_customerId_code_key" ON "ServiceRecord"("customerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_customerId_code_key" ON "Ticket"("customerId", "code");

-- CreateIndex
CREATE INDEX "DataCheck_customerId_category_idx" ON "DataCheck"("customerId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "Correction_customerId_code_key" ON "Correction"("customerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryNote_customerId_code_key" ON "DeliveryNote"("customerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Board_customerId_code_key" ON "Board"("customerId", "code");

-- CreateIndex
CREATE INDEX "Dataset_customerId_idx" ON "Dataset"("customerId");

-- CreateIndex
CREATE INDEX "LoginLog_companyId_at_idx" ON "LoginLog"("companyId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRequest_companyId_email_key" ON "AccessRequest"("companyId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "StaffName_companyId_key_key" ON "StaffName"("companyId", "key");

-- CreateIndex
CREATE INDEX "AuditLog_companyId_customerId_createdAt_idx" ON "AuditLog"("companyId", "customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_companyId_legacyId_key" ON "Customer"("companyId", "legacyId");

-- CreateIndex
CREATE INDEX "Device_companyId_customerId_vid_idx" ON "Device"("companyId", "customerId", "vid");

-- CreateIndex
CREATE UNIQUE INDEX "Device_companyId_legacyId_key" ON "Device"("companyId", "legacyId");

-- CreateIndex
CREATE UNIQUE INDEX "User_companyId_legacyId_key" ON "User"("companyId", "legacyId");

-- AddForeignKey
ALTER TABLE "CustomerSetting" ADD CONSTRAINT "CustomerSetting_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerSetting" ADD CONSTRAINT "CustomerSetting_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transporter" ADD CONSTRAINT "Transporter_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transporter" ADD CONSTRAINT "Transporter_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceMove" ADD CONSTRAINT "DeviceMove_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceMove" ADD CONSTRAINT "DeviceMove_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifecycleEvent" ADD CONSTRAINT "LifecycleEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifecycleEvent" ADD CONSTRAINT "LifecycleEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRecord" ADD CONSTRAINT "ServiceRecord_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRecord" ADD CONSTRAINT "ServiceRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataCheck" ADD CONSTRAINT "DataCheck_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataCheck" ADD CONSTRAINT "DataCheck_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Correction" ADD CONSTRAINT "Correction_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Correction" ADD CONSTRAINT "Correction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryNote" ADD CONSTRAINT "DeliveryNote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Board" ADD CONSTRAINT "Board_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Board" ADD CONSTRAINT "Board_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dataset" ADD CONSTRAINT "Dataset_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dataset" ADD CONSTRAINT "Dataset_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffName" ADD CONSTRAINT "StaffName_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row level security: every new table is scoped to the company, like the rest of FSM.
ALTER TABLE "CustomerSetting" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "CustomerSetting"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "CustomerSetting" TO fieldserve_app;

ALTER TABLE "Transporter" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Transporter"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Transporter" TO fieldserve_app;

ALTER TABLE "Vehicle" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Vehicle"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Vehicle" TO fieldserve_app;

ALTER TABLE "DeviceMove" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DeviceMove"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "DeviceMove" TO fieldserve_app;

ALTER TABLE "LifecycleEvent" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "LifecycleEvent"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "LifecycleEvent" TO fieldserve_app;

ALTER TABLE "ServiceRecord" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ServiceRecord"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ServiceRecord" TO fieldserve_app;

ALTER TABLE "Ticket" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Ticket"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Ticket" TO fieldserve_app;

ALTER TABLE "DataCheck" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DataCheck"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "DataCheck" TO fieldserve_app;

ALTER TABLE "Correction" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Correction"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Correction" TO fieldserve_app;

ALTER TABLE "DeliveryNote" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DeliveryNote"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "DeliveryNote" TO fieldserve_app;

ALTER TABLE "Board" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Board"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Board" TO fieldserve_app;

ALTER TABLE "Dataset" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Dataset"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Dataset" TO fieldserve_app;

ALTER TABLE "LoginLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "LoginLog"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "LoginLog" TO fieldserve_app;

ALTER TABLE "AccessRequest" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AccessRequest"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AccessRequest" TO fieldserve_app;

ALTER TABLE "StaffName" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "StaffName"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "StaffName" TO fieldserve_app;

