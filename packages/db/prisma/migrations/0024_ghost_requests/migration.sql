-- 5.16: a build's ghost asked for on the website, waiting for Questline Link to place it in game for
-- the account's linked player. The account writes its own; the server a player is linked on reads and
-- deletes that player's request, and nothing else (no update: it cannot move a request to another
-- account).
CREATE TABLE "GhostRequest" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "playerUuid" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "build" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GhostRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GhostRequest_accountId_playerUuid_key" ON "GhostRequest"("accountId", "playerUuid");

ALTER TABLE "GhostRequest" ADD CONSTRAINT "GhostRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "GhostRequest" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "GhostRequest" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
CREATE POLICY ghost_server_read ON "GhostRequest" FOR SELECT
  USING (EXISTS (SELECT 1 FROM "MinecraftLink" l WHERE l."deviceId" = app_setting('device_id')
    AND l."accountId" = "GhostRequest"."accountId" AND l."playerUuid" = "GhostRequest"."playerUuid"));
CREATE POLICY ghost_server_delivered ON "GhostRequest" FOR DELETE
  USING (EXISTS (SELECT 1 FROM "MinecraftLink" l WHERE l."deviceId" = app_setting('device_id')
    AND l."accountId" = "GhostRequest"."accountId" AND l."playerUuid" = "GhostRequest"."playerUuid"));
