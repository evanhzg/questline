-- 7.6: Questline as a connector in the Claude app. One row per connected MCP client, per account.
CREATE TABLE "OAuthGrant" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "codeHash" TEXT,
    "codeChallenge" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "accessHash" TEXT,
    "accessExpiresAt" TIMESTAMP(3),
    "refreshHash" TEXT,
    "refreshExpiresAt" TIMESTAMP(3),
    "oldRefreshHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "OAuthGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OAuthGrant_codeHash_key" ON "OAuthGrant"("codeHash");
CREATE UNIQUE INDEX "OAuthGrant_accessHash_key" ON "OAuthGrant"("accessHash");
CREATE UNIQUE INDEX "OAuthGrant_refreshHash_key" ON "OAuthGrant"("refreshHash");
CREATE UNIQUE INDEX "OAuthGrant_oldRefreshHash_key" ON "OAuthGrant"("oldRefreshHash");
CREATE INDEX "OAuthGrant_accountId_idx" ON "OAuthGrant"("accountId");

ALTER TABLE "OAuthGrant" ADD CONSTRAINT "OAuthGrant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Scoped by account, like every table. A code or token being checked is read by its hash alone (like a
-- device token), before its account is known; changes are then made as that account.
ALTER TABLE "OAuthGrant" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "OAuthGrant" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
CREATE POLICY oauth_read_by_token ON "OAuthGrant" FOR SELECT
  USING (app_setting('token_hash') <> '' AND app_setting('token_hash') IN ("codeHash", "accessHash", "refreshHash", "oldRefreshHash"));
