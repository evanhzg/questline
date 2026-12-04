# Progress

Pro plan: weekly reset Wednesday 5pm. Log the week % before and after each session.
Rule: heavy work early in a fresh week; no heavy task above 70% of the 5-hour window; ask the owner instead of guessing.

## Phase 0

| #    | Task                                                                                                                             | Model      | Effort | Status                                                                                                                                     | Week % before / after |
| ---- | -------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| 0.1  | Monorepo (pnpm, Turborepo), lint, CI, secret scan                                                                                | Haiku 5.5  | low    | done (PR #2)                                                                                                                               |                       |
| 0.2  | Prisma schema: users, invites, games, packs, objectives, tasks, events, sessions, plans, `ai_run`; every table scoped by account | Sonnet 5.5 | medium | done (PR #2); RLS policies and seed data still to do                                                                                       |                       |
| 0.3  | Sign-in linked to the hub's Steam login                                                                                          | Sonnet 5.5 | medium | done (this PR): Steam OpenID check, session tokens, invite-only rules. The callback route and account creation come with the web app (0.4) |                       |
| 0.4  | TODO table: inline edit, comments, history                                                                                       | Sonnet 5.5 | medium | todo                                                                                                                                       |                       |
| 0.5  | Live updates over Socket.IO                                                                                                      | Sonnet 5.5 | medium | done (PR #4); Redis adapter for several processes not wired yet                                                                            |                       |
| 0.6  | MCP server (Streamable HTTP), custom connector                                                                                   | Sonnet 5.5 | medium | todo                                                                                                                                       |                       |
| 0.7  | Status-line script posting usage; usage feed table                                                                               | Sonnet 5.5 | medium | todo                                                                                                                                       |                       |
| 0.8  | Sign-in test for `claude` and `agy` on the VPS (owner runs it)                                                                   | owner      | n/a    | todo                                                                                                                                       |                       |
| 0.9  | AI runner with ledger and quota governor                                                                                         | Opus 5.5   | high   | todo, after the reset                                                                                                                      |                       |
| 0.10 | Deployment on the VPS: systemd, nginx                                                                                            | Sonnet 5.5 | medium | todo                                                                                                                                       |                       |
| 0.11 | Phase 0 review                                                                                                                   | Opus 5.5   | medium | todo, after the reset                                                                                                                      |                       |

## This week (before Wednesday 5pm)

Only 0.1 and 0.2, on Sonnet 5.5 or Haiku 5.5. Everything on Opus waits for the reset.

## Done

- Plan written: `docs/PLAN.md`.

## CI

GitHub blocks workflow files pushed from Claude sessions. To enable CI, copy it yourself: `mkdir -p .github/workflows \&\& cp ci/ci.yml.template .github/workflows/ci.yml`, then commit from your PC.
