-- Data moved in from the old service portal is marked, and every photo says whether it is ready to show.
ALTER TABLE "Vehicle" ADD COLUMN "importedAt" TIMESTAMPTZ(3);
ALTER TABLE "ServiceRecord" ADD COLUMN "importedAt" TIMESTAMPTZ(3);
ALTER TABLE "Ticket" ADD COLUMN "importedAt" TIMESTAMPTZ(3);
ALTER TABLE "Invoice" ADD COLUMN "importedAt" TIMESTAMPTZ(3);
ALTER TABLE "Attachment" ADD COLUMN "importedAt" TIMESTAMPTZ(3), ADD COLUMN "photoState" TEXT;
