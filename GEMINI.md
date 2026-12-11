# Questline (Gemini)

`CLAUDE.md` is the **first caller** and canonical source of truth for this repo. Whenever `GEMINI.md` and `CLAUDE.md` differ, `CLAUDE.md` wins.

## Mandatory Startup Sync (Run First Every Session)

Before starting any task, check whether `CLAUDE.md` has new or updated rules:

1. Read `CLAUDE.md` directly from disk and compare `sha256sum CLAUDE.md` against `CLAUDE.md SHA-256` in **Sync Status** below.
2. Check if newer rules landed on `origin/main` since this worktree branched (e.g., `git diff HEAD origin/main -- CLAUDE.md`, and `git fetch origin main` if appropriate).
3. If `CLAUDE.md` changed (locally or on `origin/main`):
   - Follow the new/updated rules from `CLAUDE.md` immediately.
   - Update **Sync Status** (and any affected Gemini notes below) so `GEMINI.md` stays up to date.
   - Briefly inform the owner of the new or changed rules picked up from `CLAUDE.md`.

## Canonical Rules (Live Include)

@[CLAUDE.md](./CLAUDE.md)

## Working Alongside Claude

- **First caller:** Do not rewrite or override `CLAUDE.md` unless the owner explicitly asks; treat it as upstream and sync from it.
- **Model & effort:** `PROGRESS.md` lists Claude model/effort labels. Keep the one-task-per-session rule, run on the model/effort the owner selected for Gemini, and ask the owner if a task specifically requires Claude. From Phase 7, its tables also name who builds each task: a Gemini task gives its `agy` model id (`gemini-4-hydrogen-high` to build, `gemini-4-carbon-medium` for research notes); run on that, and take only Gemini's tasks, in the order its lane lists.
- **Parallel worktrees:** Because Claude and Gemini may work concurrently in separate worktrees, check `git status` and `origin/main` before updating shared tracking/release files (`PROGRESS.md`, `CHANGELOG.md`, `docs/roadmap.json`, `package.json`) so statuses and monotonic release versions stay conflict-free.

## Working as Claude's sidekick (owner, 2026-12-10)

The owner runs Gemini beside Claude on its own task from `PROGRESS.md`, started by Claude in a Pane. Work the way Claude does here:

- **One task, one branch.** Your Pane is a git worktree on its own branch from `origin/main`. Never commit to `main`, never force-push, never rebase a pushed branch: when `main` moves, merge `origin/main` into yours.
- **Ask the owner at every decision point** (names, scope, a choice between two designs, anything the task says to decide), with a Pane card: the `notify` MCP tool or `runpane notify` (`runpane notify --help`), never a question in the terminal. One card with up to four questions, 2 to 4 choices each, exactly one recommended, each saying what it does; link a short self-contained HTML page explaining the choice (in `$PANE_SCRATCH_DIR`). Keep working on what the question does not block. When a reasonable default exists and waiting costs more, take it and write "Assumed, owner to confirm" in `PROGRESS.md` and the changelog.
- **Read before writing.** Read the plan section for the task (`docs/PLAN.md`) and the code it builds on; follow the patterns already there (the runner's jobs, the stores, `asAccount`, proposals through a validator, the shared-table connection `packDb`).
- **Write like the repo.** Plain, short sentences in docs, the changelog, `PROGRESS.md` and comments; say what a thing does for the player or the owner. Comments say why, and tag the task number.
- **Check before the pull request:** `pnpm exec prettier --check .`, `pnpm roadmap:check`, and for each package you touched `pnpm --filter <package> run typecheck` and `run test`. The database tests need a migrated Postgres and run in CI; when you add tables or rows, add a database test and clean up every row it writes (foreign keys fail the cleanup otherwise).
- **Release files last**, after merging `origin/main`: the version rules in `CLAUDE.md`, `CHANGELOG.md`, `PROGRESS.md` (status, what is assumed, what was not tried), `docs/roadmap.json` then `pnpm roadmap`, and the root `package.json`.
- **Stop at a green pull request.** Open it with `gh pr create` (what it does, what is assumed, what was not tried), wait for CI, fix what fails, then say it is ready. Do not merge or deploy: Claude reviews, merges and deploys. Never touch the server.
- **Scratch files** go in `$PANE_SCRATCH_DIR`, never `/tmp` or the repository.

## Sync Status

- **Source:** `CLAUDE.md`
- **Last synced:** `2026-12-10`
- **CLAUDE.md commit:** `fada7e4`
- **CLAUDE.md SHA-256:** `0776505cebb47454343fc1310dcbb8df061244ba686bd9d75a14b76f57b6411e`
