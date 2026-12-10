-- 5.3: Questline Link. A player links to an account with a one-time code made on /settings and typed
-- in game (`/ql link <code>`); the server's MINECRAFT_SERVER token then acts for that account, for
-- that player only. Settings the app sets (packages/db/src/index.ts):
--   app.link_hash   a link code being redeemed
--   app.device_id   the server device whose token was checked

-- CreateTable
CREATE TABLE "LinkCode" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MinecraftLink" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "playerUuid" TEXT NOT NULL,
    "playerName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MinecraftLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LinkCode_codeHash_key" ON "LinkCode"("codeHash");

-- CreateIndex
CREATE INDEX "LinkCode_accountId_idx" ON "LinkCode"("accountId");

-- CreateIndex
CREATE INDEX "MinecraftLink_accountId_idx" ON "MinecraftLink"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "MinecraftLink_deviceId_playerUuid_key" ON "MinecraftLink"("deviceId", "playerUuid");

-- AddForeignKey
ALTER TABLE "LinkCode" ADD CONSTRAINT "LinkCode_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MinecraftLink" ADD CONSTRAINT "MinecraftLink_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MinecraftLink" ADD CONSTRAINT "MinecraftLink_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security.
ALTER TABLE "LinkCode" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "LinkCode" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
CREATE POLICY link_code_read ON "LinkCode" FOR SELECT
  USING ("codeHash" = app_setting('link_hash'));
CREATE POLICY link_code_redeem ON "LinkCode" FOR UPDATE
  USING ("codeHash" = app_setting('link_hash'))
  WITH CHECK ("codeHash" = app_setting('link_hash'));

ALTER TABLE "MinecraftLink" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "MinecraftLink" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
-- A server sees and removes the links made on it, and makes one only for the account whose code is
-- being redeemed.
CREATE POLICY mclink_server_read ON "MinecraftLink" FOR SELECT
  USING ("deviceId" = app_setting('device_id'));
CREATE POLICY mclink_server_unlink ON "MinecraftLink" FOR DELETE
  USING ("deviceId" = app_setting('device_id'));
CREATE POLICY mclink_server_link ON "MinecraftLink" FOR INSERT
  WITH CHECK (
    "deviceId" = app_setting('device_id')
    AND "accountId" = (SELECT "accountId" FROM "LinkCode" WHERE "codeHash" = app_setting('link_hash'))
  );
