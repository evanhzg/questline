-- 3.5: notifications. Settings on the account, Web Push subscriptions, and one row per notice sent
-- (its unique key stops a second send; the in-app toasts read it).

ALTER TABLE "Account" ADD COLUMN "notify" JSONB NOT NULL DEFAULT '{}';

CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Notice" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "blockId" TEXT,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMP(3),
    CONSTRAINT "Notice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Notice_accountId_blockId_kind_key" ON "Notice"("accountId", "blockId", "kind");
CREATE INDEX "Notice_accountId_createdAt_idx" ON "Notice"("accountId", "createdAt");
ALTER TABLE "Notice" ADD CONSTRAINT "Notice_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PushSubscription" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "PushSubscription" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
ALTER TABLE "Notice" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Notice" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
