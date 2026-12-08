# Progress

Pro plan: weekly reset Wednesday 5pm. Log the week % before and after each session.
Rule: heavy work early in a fresh week; no heavy task above 70% of the 5-hour window; ask the owner instead of guessing.

## Phase 0

| #    | Task                                                                                                                             | Model      | Effort | Status                                                                                                                                                                                                                                                                    | Week % before / after |
| ---- | -------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 0.1  | Monorepo (pnpm, Turborepo), lint, CI, secret scan                                                                                | Haiku 5.5  | low    | done (PR #2). CI runs the database tests since 0.11 and is on since 2026-12-07                                                                                                                                                                                            |                       |
| 0.2  | Prisma schema: users, invites, games, packs, objectives, tasks, events, sessions, plans, `ai_run`; every table scoped by account | Sonnet 5.5 | medium | done (PR #2); RLS policies and seed data added (0.2.1), live on the VPS since 2026-12-07                                                                                                                                                                                  | 63 / 64 (0.2.1)       |
| 0.3  | Sign-in linked to the hub's Steam login                                                                                          | Sonnet 5.5 | medium | done (this PR): Steam OpenID check, session tokens, invite-only rules. Callback route and account creation added in 0.4. Invite reuse race fixed (0.3.1)                                                                                                                  | 64 / 64 (0.3.1)       |
| 0.4  | TODO table: inline edit, comments, history                                                                                       | Sonnet 5.5 | medium | done (this PR): web app with Steam callback, task API, inline edit, comments, history, live updates                                                                                                                                                                       |                       |
| 0.5  | Live updates over Socket.IO                                                                                                      | Sonnet 5.5 | medium | done (PR #4); Redis adapter for several processes not wired yet                                                                                                                                                                                                           |                       |
| 0.6  | MCP server (Streamable HTTP), custom connector                                                                                   | Sonnet 5.5 | medium | done (PR #10): reads and proposals only; `comment` writes directly. No OAuth yet, no proposals screen, no Redis emitter                                                                                                                                                   |                       |
| 0.7  | Status-line script posting usage; usage feed table                                                                               | Sonnet 5.5 | medium | done (PR #11): `/api/usage` endpoint, status-line script with local log. No usage widget yet; the budget event waits for the governor (0.9). Checked on a real session (0.7.1)                                                                                            |                       |
| 0.8  | Sign-in test for `claude` and `agy` on the VPS (owner runs it)                                                                   | owner      | n/a    | done: the owner ran it; `claude` and `agy` install and sign in on the VPS                                                                                                                                                                                                 |                       |
| 0.9  | AI runner with ledger and quota governor                                                                                         | Opus 5.5   | high   | done (PR #24): runner, ledger, governor, AI budget widget, `ping` test job (0.9.0). Gemini first to keep Claude usage (0.9.1 to 0.9.3, PRs #26 to #28). `ping` ends `OK` on the VPS on Claude and on Gemini                                                               | 64 / 66 (0.9.0)       |
| 0.10 | Deployment on the VPS: systemd, nginx                                                                                            | Sonnet 5.5 | medium | done: live on the shared VPS with HTTPS and a nightly backup (0.10.0). Backups stay on the same server                                                                                                                                                                    |                       |
| 0.11 | Phase 0 review                                                                                                                   | Opus 5.5   | medium | done (this PR), before the reset on the owner's call: `docs/reviews/phase-0.md`. Gate passed (phone test confirmed by the owner). AI comments capped, CI template runs the database tests (0.11.0); review decisions done: AI executor, PC backups, plan updates (0.11.1) | 69 / 69 (0.11.0)      |

## Phase 1

Models and efforts follow the plan's rule ("Working within your Pro plan"): Opus at high for a new module or data model, Sonnet at medium for a feature from a clear spec. The owner can change them before each task.

| #   | Task                                                            | Model      | Effort | Status                                                                                                                                                                                                                                                                                                                   | Week % before / after |
| --- | --------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| 1.1 | MW4 knowledge pack: 37 weapons, the ladder, the gates           | Opus 5.5   | high   | done (this PR), before the reset on the owner's call: `packages/adapters/mw4`, 684 camos and gates from CODMunity, gates evaluated by rules, loaded on deploy (1.1.0). Gate rules from the tracker's headers (owner's choice); the owner checks them and JOKR's class in game                                            | not logged            |
| 1.2 | Camo grid                                                       | Sonnet 5.5 | medium | done (this PR), before the reset on the owner's call: `/camos`, matrix layout with tap to mark (owner's choice), live across screens (1.2.0). 1.3 adds counters and keyboard shortcuts                                                                                                                                   | not logged            |
| 1.3 | Manual input                                                    | Sonnet 5.5 | medium | done (this PR): counters per mode that mark the camo done at the target (owner's choices), keyboard shortcuts (1.3.0)                                                                                                                                                                                                    | not logged            |
| 1.4 | OCR through the desktop agent (screens only; never game memory) | Opus 5.5   | high   | done (this PR): `desktop/` agent reads Steam F12 screenshots and a Ctrl+F12 window copy (owner's choice); Windows OCR for labels, Tesseract for counters (owner's choice); readings wait on /camos to apply (owner's choice) (1.4.0). Parser tuned on a drawn camo screen; the check on real ones is on standby with COD | 80 / 83               |
| 1.5 | Proposals screen: accept or reject what the AI suggests         | Sonnet 5.5 | medium | done (this PR): a panel above the task list, tick and edit before adding (owner's choices), reject with an optional reason (1.5.0). Also fixes the pack-loading race that kept CI red since 1.3                                                                                                                          | 83 / 85               |
| 1.6 | Camo strategist (weekly AI plan)                                | Opus 5.5   | high   | standby (owner, 2026-12-07): MW4 is not on this PC; COD resumes when it is                                                                                                                                                                                                                                               |                       |

## Phase 2

GTA 6 completion tracker. Models and efforts follow the same rule as Phase 1; the owner can change them.

| #   | Task                                                  | Model      | Effort | Status  | Week % before / after |
| --- | ----------------------------------------------------- | ---------- | ------ | ------- | --------------------- |
| 2.1 | GTA 6 knowledge pack: every completion category       | Opus 5.5   | high   | planned |                       |
| 2.2 | Completion page: progress per category and overall    | Sonnet 5.5 | medium | planned |                       |
| 2.3 | Manual input: tap, counters, search and filters       | Sonnet 5.5 | medium | planned |                       |
| 2.4 | Reading your screenshots (screens only; never memory) | Opus 5.5   | high   | planned |                       |
| 2.5 | What to do next: a route to 100%, as proposals        | Opus 5.5   | high   | planned |                       |

## Roadmap upkeep

The overview of all phases is `docs/roadmap.json`. After a task or a milestone changes, edit that file, then run `pnpm roadmap`: it rewrites `docs/ROADMAP.md` and the roadmap block in the README. `pnpm roadmap:check` fails if they are out of date. Phase statuses must match the tables above.

## Versioning

Finishing task 0.N gives version 0.N.0 (see `CHANGELOG.md`). A small change or design update inside a finished task is 0.N.x, for example 0.4.2 for the second web design pass. The plan table does not change for these. `CHANGELOG.md` lists versions newest first. Package versions follow the newest task that touched them, so a 0.4.x patch does not lower a package version.

## This week (before Wednesday 5pm)

Phase 0 is complete: built, reviewed, and both halves of the gate passed (the owner confirmed the phone test on 2026-12-07). The review's decisions are done in 0.11.1: the AI executor under its own user, backups pulled to the owner's PC, the proposals screen as Phase 1 step 1.5, and the Claude-app connector moved to Phase 5.

Owner, once 0.11.1 is deployed: run `deploy/ai-user.sh` ("Move to the AI user" in `deploy/README.md`), and schedule `deploy/pull-backups.sh` on your PC ("Backups"). CI is on since 2026-12-07, secret scan included (0.11.4).

Phase 1 started on 2026-12-07, before the reset, on the owner's call: 1.1, the MW4 knowledge pack, is done. Owner: in game, check the three gates (what a locked Platinum, Harmonic Break and Divergence say) and JOKR's class. 1.2, the camo grid, is done too. 1.3, manual input, is done: counters per mode and keyboard shortcuts. 1.4, screen reading through the desktop agent, is done. COD is on standby (owner, 2026-12-07): MW4 is not on this PC, so the check of 1.4 on real camo screens and 1.6, the camo strategist, wait until it is. Then: set up the agent (`desktop/README.md`), read a few real camo screens, and send the `~/.questline/ocr.jsonl` lines of any it misreads, since the parser has only seen a drawn camo screen. 1.5, the proposals screen, is done: the AI's suggested tasks wait above the task list. Next is Phase 2, the GTA 6 tracker (added by the owner on 2026-12-08, before the planner), starting with 2.1 after the reset.

## Done

- Plan written: `docs/PLAN.md`.

## CI

CI is on since 2026-12-07: `.github/workflows/ci.yml` runs on every pull request and every push to main. GitHub blocks workflow files pushed from Claude sessions, so Claude edits `ci/ci.yml.template` instead. After a change to it, copy it yourself from your PC: `cp ci/ci.yml.template .github/workflows/ci.yml`, then commit and push.
