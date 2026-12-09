-- Planner inputs (3.1): the account's time zone, day exceptions, calendar feeds and their events.
-- Account.icsUrls was never used; CalendarFeed replaces it.

-- DropIndex
DROP INDEX "FixedEvent_accountId_icsUid_key";

-- AlterTable
ALTER TABLE "Account" DROP COLUMN "icsUrls",
ADD COLUMN     "timezone" TEXT;

-- AlterTable
ALTER TABLE "FixedEvent" ADD COLUMN     "allDay" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "busy" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "feedId" TEXT;

-- CreateTable
CREATE TABLE "AvailabilityDay" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "windows" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AvailabilityDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarFeed" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "lastFetchedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "eventCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarFeed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilityDay_accountId_day_key" ON "AvailabilityDay"("accountId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarFeed_accountId_url_key" ON "CalendarFeed"("accountId", "url");

-- CreateIndex
CREATE INDEX "AvailabilityRule_accountId_idx" ON "AvailabilityRule"("accountId");

-- CreateIndex
CREATE INDEX "FixedEvent_accountId_startsAt_idx" ON "FixedEvent"("accountId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "FixedEvent_feedId_icsUid_key" ON "FixedEvent"("feedId", "icsUid");

-- AddForeignKey
ALTER TABLE "AvailabilityDay" ADD CONSTRAINT "AvailabilityDay_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarFeed" ADD CONSTRAINT "CalendarFeed_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedEvent" ADD CONSTRAINT "FixedEvent_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "CalendarFeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The first schema allowed "play"; the template now holds "free" and "work" only.
UPDATE "AvailabilityRule" SET "kind" = 'free' WHERE "kind" NOT IN ('free', 'work');

-- Row-level security, as for every table scoped by account (see 0003_rls).
ALTER TABLE "AvailabilityDay" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "AvailabilityDay" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "CalendarFeed" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "CalendarFeed" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

-- An event may point only at a feed of the same account.
DROP POLICY by_account ON "FixedEvent";
CREATE POLICY by_account ON "FixedEvent" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id') AND ("FixedEvent"."feedId" IS NULL OR EXISTS (SELECT 1 FROM "CalendarFeed" f WHERE f."id" = "FixedEvent"."feedId" AND f."accountId" = app_setting('account_id'))));
