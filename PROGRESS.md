# Progress

Pro plan: weekly reset Wednesday 5pm. Log the week % before and after each session.
Rule: heavy work early in a fresh week; no heavy task above 70% of the 5-hour window; ask the owner instead of guessing.

## Phase 0

| #    | Task                                                                                                                             | Model      | Effort | Status                                                                                                                                                                                                          | Week % before / after |
| ---- | -------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 0.1  | Monorepo (pnpm, Turborepo), lint, CI, secret scan                                                                                | Haiku 5.5  | low    | done (PR #2)                                                                                                                                                                                                    |                       |
| 0.2  | Prisma schema: users, invites, games, packs, objectives, tasks, events, sessions, plans, `ai_run`; every table scoped by account | Sonnet 5.5 | medium | done (PR #2); RLS policies and seed data added (0.2.1), live on the VPS since 2026-12-07                                                                                                                        | 63 / 64 (0.2.1)       |
| 0.3  | Sign-in linked to the hub's Steam login                                                                                          | Sonnet 5.5 | medium | done (this PR): Steam OpenID check, session tokens, invite-only rules. Callback route and account creation added in 0.4. Invite reuse race fixed (0.3.1)                                                        | 64 / 64 (0.3.1)       |
| 0.4  | TODO table: inline edit, comments, history                                                                                       | Sonnet 5.5 | medium | done (this PR): web app with Steam callback, task API, inline edit, comments, history, live updates                                                                                                             |                       |
| 0.5  | Live updates over Socket.IO                                                                                                      | Sonnet 5.5 | medium | done (PR #4); Redis adapter for several processes not wired yet                                                                                                                                                 |                       |
| 0.6  | MCP server (Streamable HTTP), custom connector                                                                                   | Sonnet 5.5 | medium | done (PR #10): reads and proposals only; `comment` writes directly. No OAuth yet, no proposals screen, no Redis emitter                                                                                         |                       |
| 0.7  | Status-line script posting usage; usage feed table                                                                               | Sonnet 5.5 | medium | done (PR #11): `/api/usage` endpoint, status-line script with local log. No usage widget yet; the budget event waits for the governor (0.9). Checked on a real session (0.7.1)                                  |                       |
| 0.8  | Sign-in test for `claude` and `agy` on the VPS (owner runs it)                                                                   | owner      | n/a    | done: the owner ran it; `claude` and `agy` install and sign in on the VPS                                                                                                                                       |                       |
| 0.9  | AI runner with ledger and quota governor                                                                                         | Opus 5.5   | high   | done (this PR), started before the reset on the owner's call: runner, ledger, governor, AI budget widget, `ping` test job (0.9.0). The VPS run waits for the owner to sign `claude` in for the `questline` user | 64 / 66 (0.9.0)       |
| 0.10 | Deployment on the VPS: systemd, nginx                                                                                            | Sonnet 5.5 | medium | done: live on the shared VPS with HTTPS and a nightly backup (0.10.0). Backups stay on the same server                                                                                                          |                       |
| 0.11 | Phase 0 review                                                                                                                   | Opus 5.5   | medium | todo, after the reset                                                                                                                                                                                           |                       |

## Roadmap upkeep

The overview of all phases is `docs/roadmap.json`. After a task or a milestone changes, edit that file, then run `pnpm roadmap`: it rewrites `docs/ROADMAP.md` and the roadmap block in the README. `pnpm roadmap:check` fails if they are out of date. Phase 0 statuses must match the table above.

## Versioning

Finishing task 0.N gives version 0.N.0 (see `CHANGELOG.md`). A small change or design update inside a finished task is 0.N.x, for example 0.4.2 for the second web design pass. The plan table does not change for these. `CHANGELOG.md` lists versions newest first. Package versions follow the newest task that touched them, so a 0.4.x patch does not lower a package version.

## This week (before Wednesday 5pm)

Sonnet 5.5 or Haiku 5.5 only. 0.9 was done early, on the owner's call. 0.11 (Opus) waits for the reset.

Phase 0 gate, AI half: follow "AI runner" in `deploy/README.md` on the VPS, then `deploy/runner.sh enqueue ping`. The run must end `OK` in the ledger.

## Done

- Plan written: `docs/PLAN.md`.

## CI

GitHub blocks workflow files pushed from Claude sessions. To enable CI, copy it yourself: `mkdir -p .github/workflows \&\& cp ci/ci.yml.template .github/workflows/ci.yml`, then commit from your PC.
