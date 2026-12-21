-- Non Dedicated chat: Reply, Delete for everyone, and who read each message (Info, blue ticks).
ALTER TABLE "NdMessage" ADD COLUMN "replyToId" TEXT;
ALTER TABLE "NdMessage" ADD COLUMN "deletedByName" TEXT;

CREATE TABLE "NdMessageRead" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NdMessageRead_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NdMessageRead_messageId_userId_key" ON "NdMessageRead"("messageId", "userId");
CREATE INDEX "NdMessageRead_companyId_messageId_idx" ON "NdMessageRead"("companyId", "messageId");
ALTER TABLE "NdMessageRead" ADD CONSTRAINT "NdMessageRead_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "NdMessageRead" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdMessageRead"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdMessageRead" TO fieldserve_app;
