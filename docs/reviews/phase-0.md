# Phase 0 review (task 0.11)

Reviewed on 2026-12-07 with Opus 5.5 at medium effort, against `main` at PR #28. It was done before the Wednesday reset, on the owner's call. It checks the Phase 0 checklist and gate from `docs/PLAN.md` and the safety rules in its risk table ("the safety rules double as a review checklist").

## Gate

> A task edited on your phone shows live on the PC, and a test AI run lands in the ledger.

| Half                              | Result                                                                                                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A test AI run lands in the ledger | **Passed.** `ping` ended `OK` on the VPS on Claude (Haiku, 17:57 and 18:14) and on Gemini (from 18:24 with a structured result read through MCP). Each run has its row in `AiRun`. |
| Phone edit shows live on the PC   | **Owner to confirm.** Live updates are built and tested (0.5), and the site is live over HTTPS (0.10), but this review cannot hold a phone.                                        |

## Checklist

| Item                                                         | State                                                                                                                                                                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Monorepo, CI, secret scan                                    | Done. CI was still off at review time; its template now also runs the database tests and the roadmap check (see below).                                                                                                                    |
| Sign-in linked to the hub's Steam login                      | Done (0.3, 0.4). Cookies are `httpOnly`, `sameSite=lax`, `secure` over HTTPS.                                                                                                                                                              |
| Schema scoped by account                                     | Done. Every account table has `accountId` or hangs off one (`TaskRule` via its task, `Block` via its day plan). Row-level security covers all 19 of them. The services log in as `questline_app`, which owns nothing and cannot bypass it. |
| TODO table: inline edit, comments, history                   | Done (0.4).                                                                                                                                                                                                                                |
| Live updates over Socket.IO                                  | Done (0.5). A socket can only join its own account's room. One process, so no Redis yet.                                                                                                                                                   |
| MCP server, added to the Claude app as a custom connector    | **Partly.** The server works with device tokens, and the runner uses it. Adding it to the Claude app needs OAuth, which is not built.                                                                                                      |
| AI runner on the VPS with ledger, usage feed, quota governor | Done (0.9, 0.9.1 to 0.9.3), with Gemini first.                                                                                                                                                                                             |
| Deployment with systemd and nginx                            | Done (0.10, 0.10.1).                                                                                                                                                                                                                       |

## Safety rules

| Rule                                                      | Finding                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Screens, files and official APIs only; no game memory     | Holds. No code reads another process; the inputs so far are the web app, the status line and the official CLIs.                                                                                                                                                                                      |
| Every table scoped by account                             | Holds (above). The database tests now run against Postgres; before this review they were skipped everywhere, CI included.                                                                                                                                                                            |
| The AI writes proposals only, through a validator         | Holds for tasks: `propose_tasks` validates each task, skips duplicates, and allows 20 tasks per proposal and 5 waiting proposals. `comment` writes directly, tagged as the AI's (an accepted exception since 0.6). **Fixed here:** it had no cap; it now allows 10 AI comments per account per hour. |
| The runner refuses jobs that are not the owner's          | Holds: it only starts for the owner's account, and the MCP server refuses a run header that names another account's run.                                                                                                                                                                             |
| No secrets in the repo                                    | Holds. Secrets live in `/etc/questline/questline.env` (root, group `questline`, mode 0640), and `set-env.sh` hides secret values. gitleaks runs in CI once CI is on.                                                                                                                                 |
| Official CLIs on the plan; never `--bare`; pinned version | Holds for Claude: version 2.1.337, auto-update off, plan sign-in checked on every run. `agy` updates itself; see finding 6.                                                                                                                                                                          |

## Findings, most important first

1. **There is no screen to review proposals.** The AI's task proposals wait in the database with no way to accept or reject them. Phase 1's camo strategist (1.5) will produce proposals, so this screen has to exist by then. _Owner decision:_ fold it into 1.5, or add it before 1.5 as a step of its own.
2. **The AI CLIs run as the `questline` user, which can read the env file**, including the owner database password and the session secret. Today three things stand in the way: Claude gets no built-in tools, Gemini's gate denies every non-Questline tool, and the runner strips secrets from the AI's environment. That is enough for `ping`, but not a boundary to rely on once jobs read the web. Even the restricted database password would be too much, since a connection can name any account. _Recommendation, before the first job that reads outside content:_ run `claude` and `agy` as a separate user that cannot read `/etc/questline` or the checkout's secrets. _Owner decision_ (a server change).
3. **CI is still off.** The template now starts a throwaway Postgres, applies the migrations and the restricted role, and runs every test. It also checks the roadmap. All 94 tests passed this way on a local Postgres. _Owner action:_ after this PR merges, copy `ci/ci.yml.template` to `.github/workflows/ci.yml` again, then commit and push it from your PC.
4. **Backups stay on the same server.** A disk loss or a lost VPS takes the data and its backups together. _Owner decision:_ copy the nightly dump off the server, for example to your PC or to object storage.
5. **The MCP server is not in the Claude app yet** (the checklist item above). It needs OAuth. _Recommendation:_ move it to Phase 5, beside friends' own AI, unless you want to use Questline from the Claude app sooner.
6. **Gemini depends on `agy` internals.** The grants, the gate's tool names and the result format were checked on `agy` 1.5.24, and `agy` updates itself. If an update changes them, Gemini runs fail and Claude takes the jobs, which is safe but uses your Claude plan. _Recommendation:_ when Claude starts taking jobs, look at `journalctl -u questline-runner`; the Gemini error is logged there.
7. **Claude usage readings go stale while Gemini does the work.** They come from Claude runs and from your status line. If neither has reported for six hours, the governor treats Claude as unknown and allows only Haiku on it. That is fine while Gemini is up, and one Claude Code session on your PC refreshes it.
8. **Rules-only fallbacks do not exist yet.** When the governor answers "rules", the run is skipped. Each job's fallback comes with the job.

## Changes made in this review (0.11.0)

- MCP `comment`: at most 10 AI comments per account per hour, with a test.
- `ci/ci.yml.template`: a Postgres service, migrations and the restricted role, so the row-level security, MCP and runner-store tests run; plus `pnpm roadmap:check`.
- `PROGRESS.md`, `docs/roadmap.json` and the README updated: 0.11 done, stale notes on 0.1, 0.7 and 0.9 corrected.
