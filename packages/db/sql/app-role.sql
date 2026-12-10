-- The role the web app and MCP server log in as. It owns nothing, so row-level security applies to it.
-- Run as a Postgres superuser on the Questline database, after migrations. Safe to run again.
-- It sets no password: deploy/app-role.sh does that.
\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'questline_app') THEN
    CREATE ROLE questline_app LOGIN;
  END IF;
END $$;
ALTER ROLE questline_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO questline_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO questline_app;
-- Tables added by later migrations. Each one needs its own policy: rls.test.ts fails otherwise.
ALTER DEFAULT PRIVILEGES FOR ROLE questline IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO questline_app;

-- Shared game data is read-only for the app, and migration records are none of its business.
REVOKE INSERT, UPDATE, DELETE ON "Game", "KnowledgePack", "Node", "Edge", "PackText", "PackWalkthrough", "PackItem", "PackBuild", "PackRecipe", "PackTag", "PackBlock", "PackTexture", "PackStructure" FROM questline_app;
REVOKE ALL ON "_prisma_migrations" FROM questline_app;
