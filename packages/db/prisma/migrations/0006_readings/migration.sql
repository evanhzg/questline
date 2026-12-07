-- Screen readings (1.4): what the desktop agent read on a game screen, waiting for the player.

-- CreateEnum
CREATE TYPE "ReadingStatus" AS ENUM ('PENDING', 'APPLIED', 'DISMISSED');

-- CreateTable
CREATE TABLE "Reading" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "deviceId" TEXT,
    "game" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "imageHash" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "notes" JSONB NOT NULL DEFAULT '[]',
    "screen" JSONB NOT NULL,
    "status" "ReadingStatus" NOT NULL DEFAULT 'PENDING',
    "applied" JSONB,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "Reading_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Reading_accountId_status_createdAt_idx" ON "Reading"("accountId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Reading_accountId_imageHash_key" ON "Reading"("accountId", "imageHash");

-- AddForeignKey
ALTER TABLE "Reading" ADD CONSTRAINT "Reading_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reading" ADD CONSTRAINT "Reading_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Row-level security, as for every table scoped by account (see 0003_rls).
ALTER TABLE "Reading" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Reading" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
