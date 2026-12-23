-- ND test settings: automatic re-checks after a failed test.
ALTER TABLE "NdTestConfig" ADD COLUMN "autoRetries" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "NdTestConfig" ADD COLUMN "autoRetrySeconds" INTEGER NOT NULL DEFAULT 60;
