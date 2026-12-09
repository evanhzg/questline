-- The private ICS feed of the plan (3.2): one secret link per account, only its hash is stored.

-- CreateTable
CREATE TABLE "PlanFeed" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanFeed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlanFeed_accountId_key" ON "PlanFeed"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanFeed_tokenHash_key" ON "PlanFeed"("tokenHash");

-- AddForeignKey
ALTER TABLE "PlanFeed" ADD CONSTRAINT "PlanFeed_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: by account, plus a read by token so the feed can find its account (as Device does).
ALTER TABLE "PlanFeed" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "PlanFeed" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
CREATE POLICY read_by_token ON "PlanFeed" FOR SELECT
  USING ("tokenHash" = app_setting('token_hash'));
