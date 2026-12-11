-- 7.7: friends, sharing and presence.

ALTER TABLE "Account" ADD COLUMN "lastSeenAt" TIMESTAMP(3);

CREATE TABLE "Friendship" (
    "id" TEXT NOT NULL,
    "aId" TEXT NOT NULL,
    "bId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'friends',
    "blockedBy" TEXT,
    "via" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Friendship_pkey" PRIMARY KEY ("id"),
    -- One row per pair, the lower id first, never oneself.
    CONSTRAINT "Friendship_order" CHECK ("aId" < "bId"),
    CONSTRAINT "Friendship_status" CHECK ("status" IN ('friends', 'blocked')),
    CONSTRAINT "Friendship_blocker" CHECK (
      ("status" = 'blocked') = ("blockedBy" IS NOT NULL) AND ("blockedBy" IS NULL OR "blockedBy" IN ("aId", "bId"))
    )
);
CREATE UNIQUE INDEX "Friendship_aId_bId_key" ON "Friendship"("aId", "bId");
CREATE INDEX "Friendship_bId_idx" ON "Friendship"("bId");
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_aId_fkey" FOREIGN KEY ("aId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_bId_fkey" FOREIGN KEY ("bId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FriendLink" (
    "id" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FriendLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FriendLink_codeHash_key" ON "FriendLink"("codeHash");
CREATE INDEX "FriendLink_issuerId_idx" ON "FriendLink"("issuerId");
ALTER TABLE "FriendLink" ADD CONSTRAINT "FriendLink_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ShareCard" (
    "accountId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ShareCard_pkey" PRIMARY KEY ("accountId", "scope")
);
ALTER TABLE "ShareCard" ADD CONSTRAINT "ShareCard_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Whether two accounts are friends now. Read as the caller, so it only ever sees their own pairs.
CREATE FUNCTION are_friends(x text, y text) RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
      SELECT 1 FROM "Friendship"
      WHERE "aId" = least(x, y) AND "bId" = greatest(x, y) AND "status" = 'friends'
    )
  $$;

ALTER TABLE "Friendship" ENABLE ROW LEVEL SECURITY;
CREATE POLICY friendship_read ON "Friendship" FOR SELECT
  USING (app_setting('account_id') IN ("aId", "bId"));
-- Either may change or end it, except a block: only the one who blocked can lift it.
CREATE POLICY friendship_edit ON "Friendship" FOR UPDATE
  USING (app_setting('account_id') IN ("aId", "bId") AND ("status" <> 'blocked' OR "blockedBy" = app_setting('account_id')))
  WITH CHECK (app_setting('account_id') IN ("aId", "bId") AND ("status" <> 'blocked' OR "blockedBy" = app_setting('account_id')));
CREATE POLICY friendship_end ON "Friendship" FOR DELETE
  USING (app_setting('account_id') IN ("aId", "bId") AND ("status" <> 'blocked' OR "blockedBy" = app_setting('account_id')));
-- Signing up with an invite: the new account and the invite's issuer become friends.
CREATE POLICY friendship_from_invite ON "Friendship" FOR INSERT
  WITH CHECK (
    "status" = 'friends' AND "via" = 'invite'
    AND EXISTS (SELECT 1 FROM "Invite" i WHERE i."codeHash" = app_setting('invite_hash') AND i."issuerId" IN ("aId", "bId"))
    AND EXISTS (SELECT 1 FROM "Account" a WHERE a."steamId" = app_setting('steam_id') AND a."id" IN ("aId", "bId"))
  );

ALTER TABLE "FriendLink" ENABLE ROW LEVEL SECURITY;
CREATE POLICY friendlink_issuer ON "FriendLink" FOR ALL
  USING ("issuerId" = app_setting('account_id'))
  WITH CHECK ("issuerId" = app_setting('account_id'));

-- Using a friend link: the signed-in account becomes the issuer's friend. The link's row belongs to
-- the issuer, so this runs as the table owner, and checks everything itself: the link is unused and
-- current, it is not the caller's own, and the pair is not blocked. Returns the issuer, or an error
-- word: 'invalid', 'own', 'blocked'. Already friends: the issuer, and the link stays unused.
CREATE FUNCTION redeem_friend_link(code_hash text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  DECLARE
    me text := app_setting('account_id');
    link "FriendLink"%ROWTYPE;
    pair "Friendship"%ROWTYPE;
  BEGIN
    IF me IS NULL THEN RETURN 'invalid'; END IF;
    SELECT * INTO link FROM "FriendLink"
      WHERE "codeHash" = code_hash AND "usedAt" IS NULL AND "expiresAt" > now()
      FOR UPDATE;
    IF NOT FOUND THEN RETURN 'invalid'; END IF;
    IF link."issuerId" = me THEN RETURN 'own'; END IF;
    SELECT * INTO pair FROM "Friendship"
      WHERE "aId" = least(me, link."issuerId") AND "bId" = greatest(me, link."issuerId");
    IF FOUND AND pair."status" = 'blocked' THEN RETURN 'blocked'; END IF;
    IF FOUND THEN RETURN link."issuerId"; END IF;
    INSERT INTO "Friendship" ("id", "aId", "bId", "via")
      VALUES ('fr_' || md5(random()::text || clock_timestamp()::text), least(me, link."issuerId"), greatest(me, link."issuerId"), 'link');
    UPDATE "FriendLink" SET "usedAt" = now() WHERE "id" = link."id";
    RETURN link."issuerId";
  END
  $$;

-- The caller's friends, and those they blocked: only the name and, unless they hid it, when they were
-- last on Questline. Row-level security lets an account read only its own row; this is all it gets of
-- the others'. Someone who blocked the caller does not appear.
CREATE FUNCTION friend_accounts() RETURNS TABLE (
  "id" text, "displayName" text, "lastSeenAt" timestamp(3), "status" text, "blockedByMe" boolean, "via" text, "since" timestamp(3)
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT a."id", a."displayName",
      CASE WHEN f."status" = 'friends' AND coalesce(a."prefs"->>'showOnline', 'true') <> 'false'
        THEN a."lastSeenAt" END,
      f."status", f."blockedBy" IS NOT NULL, f."via", f."createdAt"
    FROM "Friendship" f
    JOIN "Account" a ON a."id" = CASE WHEN f."aId" = app_setting('account_id') THEN f."bId" ELSE f."aId" END
    WHERE app_setting('account_id') IN (f."aId", f."bId")
      AND (f."status" = 'friends' OR f."blockedBy" = app_setting('account_id'))
  $$;

-- Sharing only ever goes to a friend; a friend may drop what is shared with them.
DROP POLICY share_owner ON "Share";
CREATE POLICY share_owner ON "Share" FOR ALL
  USING ("ownerId" = app_setting('account_id'))
  WITH CHECK ("ownerId" = app_setting('account_id') AND are_friends("ownerId", "friendId"));
CREATE POLICY share_friend_drop ON "Share" FOR DELETE
  USING ("friendId" = app_setting('account_id'));

ALTER TABLE "ShareCard" ENABLE ROW LEVEL SECURITY;
CREATE POLICY card_own ON "ShareCard" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
CREATE POLICY card_friend_read ON "ShareCard" FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM "Share" s
      WHERE s."ownerId" = "ShareCard"."accountId" AND s."friendId" = app_setting('account_id')
        AND s."scope" = "ShareCard"."scope"
    )
    AND are_friends("accountId", app_setting('account_id'))
  );

-- Members who joined before 7.7 all came through the owner's invites: they become the owner's
-- friends (owner's choice, 2026-12-11). Nothing is shared until each of them shares it.
INSERT INTO "Friendship" ("id", "aId", "bId", "via")
SELECT 'fr_' || md5(o."id" || m."id"), least(o."id", m."id"), greatest(o."id", m."id"), 'existing'
FROM "Account" o JOIN "Account" m ON m."id" <> o."id" AND NOT m."isOwner"
WHERE o."isOwner";
