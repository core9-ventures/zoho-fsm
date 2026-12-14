-- A device can be linked to the vehicle (an Asset) it is installed on, so the Assets page can list every device with its
-- vehicle. Several devices can be on one vehicle. No foreign key: like "installationId", it is looked up by id and a
-- missing or deleted asset just means "no vehicle". Status stays a text column: FREE (in stock), USED (installed) or
-- FAULTY.
ALTER TABLE "Device" ADD COLUMN "assetId" TEXT;
CREATE INDEX "Device_companyId_assetId_idx" ON "Device"("companyId", "assetId");
