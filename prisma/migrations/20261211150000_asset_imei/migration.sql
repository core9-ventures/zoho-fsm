-- An asset is identified by the IMEI of its device. The old free-text serial number stays in its column but is no
-- longer on the forms; a serial that is already a 15-digit IMEI is copied over.
ALTER TABLE "Asset" ADD COLUMN "imei" TEXT;
CREATE INDEX "Asset_companyId_imei_idx" ON "Asset"("companyId", "imei");
UPDATE "Asset" SET "imei" = "serialNo" WHERE "serialNo" ~ '^[0-9]{15}$';
-- Fill the rest from the device installed on the vehicle (devices of earlier installations).
UPDATE "Asset" a SET "imei" = d."imei"
FROM "Device" d
WHERE a."imei" IS NULL AND d."assetId" = a."id" AND d."imei" ~ '^[0-9]{15}$'
  AND NOT EXISTS (SELECT 1 FROM "Asset" x WHERE x."companyId" = a."companyId" AND x."imei" = d."imei" AND x."deletedAt" IS NULL);
