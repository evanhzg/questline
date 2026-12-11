-- 7.8: profile pages and renaming.

ALTER TABLE "Account"
  ADD COLUMN "handle" TEXT,
  ADD COLUMN "steamName" TEXT,
  ADD COLUMN "avatarUrl" TEXT,
  ADD COLUMN "nameSetAt" TIMESTAMP(3),
  ADD COLUMN "handleSetAt" TIMESTAMP(3);

-- Existing members: player and the end of their Steam ID, made unique if two ever share it.
UPDATE "Account" SET "handle" = 'player' || right("steamId", 6);
UPDATE "Account" a SET "handle" = left(a."handle", 13) || '_' || right(a."id", 6)
WHERE EXISTS (SELECT 1 FROM "Account" b WHERE b."handle" = a."handle" AND b."id" < a."id");

ALTER TABLE "Account"
  ALTER COLUMN "handle" SET DEFAULT ('p_'::text || substr(md5(((random())::text || (clock_timestamp())::text)), 1, 10)),
  ALTER COLUMN "handle" SET NOT NULL,
  ADD CONSTRAINT "Account_handle_format" CHECK ("handle" ~ '^[a-z0-9_]{3,20}$');
CREATE UNIQUE INDEX "Account_handle_key" ON "Account"("handle");

-- Friends now also see each other's handle and picture. Same rules as 7.7's: only the caller's friends
-- and those they blocked; nothing else of their accounts.
DROP FUNCTION friend_accounts();
CREATE FUNCTION friend_accounts() RETURNS TABLE (
  "id" text, "displayName" text, "lastSeenAt" timestamp(3), "status" text, "blockedByMe" boolean,
  "via" text, "since" timestamp(3), "handle" text, "avatarUrl" text
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT a."id", a."displayName",
      CASE WHEN f."status" = 'friends' AND coalesce(a."prefs"->>'showOnline', 'true') <> 'false'
        THEN a."lastSeenAt" END,
      f."status", f."blockedBy" IS NOT NULL, f."via", f."createdAt", a."handle", a."avatarUrl"
    FROM "Friendship" f
    JOIN "Account" a ON a."id" = CASE WHEN f."aId" = app_setting('account_id') THEN f."bId" ELSE f."aId" END
    WHERE app_setting('account_id') IN (f."aId", f."bId")
      AND (f."status" = 'friends' OR f."blockedBy" = app_setting('account_id'))
  $$;
