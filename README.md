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

Early. Phase 0 is complete and Phase 1 is next; see [`PROGRESS.md`](PROGRESS.md) for the task list. Each phase ends on a usable milestone, shown below. Signed-in users see the same roadmap, step by step, on the site's Progress page (`/progress`), built from `docs/roadmap.json`.

<!-- prettier-ignore-start -->
<!-- roadmap:start -->
Updated 2026-12-11. The full list of steps is in [`docs/ROADMAP.md`](docs/ROADMAP.md); the task table is in [`PROGRESS.md`](PROGRESS.md).

| Phase | When | Steps done | Usable milestone |
| --- | --- | --- | --- |
| P0 Foundations | Weeks 1 to 2 | 11 of 11 | 🟢 Reached: a task edited on your phone shows live on the PC, and a test AI run lands in the ledger |
| P1 COD tracker | Weeks 3 to 4 | 5 of 6 | ⚪ Not yet: First usable version: your real camo state is in Questline, checked by OCR, and the strategist plans your week of camo goals |
| P2 GTA 6 tracker | Weeks 5 to 6 | 4 of 5 | ⚪ Not yet: your real GTA 6 progress is in Questline, every category is counted, and it lists what to do next |
| P3 Planner | Weeks 7 to 8 | 7 of 7 | ⚪ Not yet: a full week is planned around your work and events, and check-ins re-pack the day |
| P4 Settings and customisation | Week 9 | 5 of 5 | ⚪ Not yet: you change how the site looks and which AI does each job, with no server edit |
| P5 Minecraft | Weeks 10 to 15 | 17 of 17 | ⚪ Not yet: you follow a walkthrough tailored to your save, with interactive 3D builds you can place as ghosts in game |
| P6 CS2 | Weeks 16 to 17 | 0 of 4 | ⚪ Not yet: matches arrive on their own after each game, and the first weekly report names two focus areas |
| **P7 Autonomy and evolution** | Weeks 18 to 20 | 6 of 8 | ⚪ Not yet: one area runs at L2 for two weeks, evolution signals cite their evidence, and a friend's AI job runs on their own plan, and a friend sees only what you shared with them |
| P8 Adapter SDK and projects | Week 20 on | 0 of 5 | ⚪ Not yet: a new game is added from a manifest alone, and a project is tracked from GitHub evidence |
| P9 Stretch | Later | 0 of 4 | No gate |
<!-- roadmap:end -->
<!-- prettier-ignore-end -->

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

Send it as `Authorization: Bearer <token>`. Tools: `get_profile`, `list_tasks`, `get_history`, `get_progress`, `get_schedule`, `propose_tasks`, `comment`, `set_block_goals`. The AI cannot change tasks directly: `propose_tasks` creates a proposal that waits for review. `comment` is shown as written by the AI. `set_block_goals` goes through the planner's validator and applies at once (the owner's choice for the planner), recorded as an applied proposal; each goal can be undone on `/planner`.

### AI runner

`apps/runner` runs queued AI jobs with `claude -p` on your own plan and records each one in the ledger (`AiRun`). Before every job, the quota governor in `packages/ai` checks your usage and picks the route. The runner works for the owner's account only (`OWNER_STEAM_ID`) and needs `claude` signed in on the machine it runs on.

```bash
export RUNNER_MCP_TOKEN=<token from the MCP token command>   # MCP_PORT tells it where the MCP server is
pnpm --filter @questline/runner runner enqueue ping   # queue the test job
pnpm --filter @questline/runner runner once           # run what is due, once
pnpm --filter @questline/runner runner status         # mode, usage, queue, last runs
pnpm --filter @questline/runner runner plan           # plan today and the next six days now
```

The worker also plans the coming seven days every night after 03:00 in your time zone (no AI involved), the same as Plan the next 7 days on `/planner`. Then, if today has task blocks, it queues `nightly_plan`, the AI goal pass, which writes each block's goal, success criterion and check-in question. To run it by hand: `runner enqueue nightly_plan '{"day":"YYYY-MM-DD"}'`, then `runner once`.

`approve <runId>` lets a job that waits for your OK go ahead, and `cancel <runId>` drops it. On the VPS, use `deploy/runner.sh` (see `deploy/README.md`).

With `RUNNER_AGY_BIN` pointing at a signed-in `agy`, every job runs on Gemini first, to keep Claude usage. Claude runs a job only while Gemini is set aside after a failure. `RUNNER_PREFER=claude` puts Claude first again.

In development the runner runs `claude` and `agy` itself. On the VPS they run in the AI executor (`src/executor.ts`, `questline-ai.service`), under a user that cannot read the server's secrets; `RUNNER_EXECUTOR` points the runner at its socket.

Tests that touch the database run when `DATABASE_URL` points at a migrated Postgres.

The database package expects a PostgreSQL URL in `DATABASE_URL`. A local default is set in `packages/db/prisma.config.ts`.

CI is provided as a template in `ci/ci.yml.template`; copy it to `.github/workflows/ci.yml` to enable it.

## Rules the project keeps

- No reading game memory and no injection: inputs are screens, files and official APIs only.
- Every user-owned table is scoped by account.
- Secrets never go in the repository.

## Licence

Private project; all rights reserved for now.
