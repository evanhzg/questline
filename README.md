<p align="center">
  <img src="brand/questline-logo.svg" alt="Questline logo" width="120" />
</p>

<h1 align="center">Questline</h1>

<p align="center">
  Track your progress across games and projects, and let an AI walk you through the next step.
</p>

## What it is

Questline keeps your goals in one place and turns them into a route: what to do next, in what order, and when.

- **Game modules:** COD MW4 and Warzone camo grind (Gold, Platinum, Divergence), Minecraft modpack advancements (All the Mons first), CS2 stats and coaching. New games are added from a manifest.
- **AI walkthrough:** a continuous, detailed path built from the game's data and your measured pace. The AI writes proposals; rules and a validator decide what changes.
- **TODO table:** filled in by the AI, editable by you, with comments and history.
- **Planner:** a day-by-day view with half-hour blocks, built around your availability and fixed events.
- **Friends:** invite-only accounts, each with their own AI setup and opt-in sharing.

The full design is in [`docs/PLAN.md`](docs/PLAN.md).

## Status

Early. Phase 0 is in progress; see [`PROGRESS.md`](PROGRESS.md) for the task list.

| Done                                                                  | Next                  |
| --------------------------------------------------------------------- | --------------------- |
| Monorepo, schema, live updates, Steam sign-in, TODO table, MCP server | Usage feed, AI runner |

## Repository layout

```text
apps/        web, mcp (exist), worker, ai-runner
packages/    db (Prisma), realtime, auth, core, adapters  (db, realtime, auth exist)
brand/       logo and web icons
docs/        the master plan
ci/          CI workflow template
```

## Development

Requires Node 22 and pnpm 10.

```bash
pnpm install
cp .env.example .env            # then fill it in
pnpm --filter @questline/db migrate:dev
pnpm build
pnpm --filter @questline/web dev   # http://localhost:3000
```

### Usage feed

`tools/statusline` is a Claude Code status line that shows your 5-hour and weekly usage and posts them to Questline. Setup is in [`tools/statusline/README.md`](tools/statusline/README.md). Mint its token with `pnpm --filter @questline/web device-token <accountId> "my PC"`.

### MCP server

`apps/mcp` serves tools to an AI client over Streamable HTTP at `/mcp` (default `127.0.0.1:3200`; set `MCP_PORT` and `MCP_HOST`). Each client uses its own token, which belongs to one account.

```bash
pnpm --filter @questline/mcp token <accountId> "My AI client"   # prints a token once
pnpm --filter @questline/mcp dev
```

Send it as `Authorization: Bearer <token>`. Tools: `get_profile`, `list_tasks`, `get_history`, `get_progress`, `propose_tasks`, `comment`. The AI cannot change tasks directly: `propose_tasks` creates a proposal that waits for review. `comment` is the one direct write, and it is shown as written by the AI.

Tests that touch the database run when `DATABASE_URL` points at a migrated Postgres.

The database package expects a PostgreSQL URL in `DATABASE_URL`. A local default is set in `packages/db/prisma.config.ts`.

CI is provided as a template in `ci/ci.yml.template`; copy it to `.github/workflows/ci.yml` to enable it.

## Rules the project keeps

- No reading game memory and no injection: inputs are screens, files and official APIs only.
- Every user-owned table is scoped by account.
- Secrets never go in the repository.

## Licence

Private project; all rights reserved for now.
