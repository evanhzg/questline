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
- **Model & effort:** `PROGRESS.md` lists Claude model/effort labels. Keep the one-task-per-session rule, run on the model/effort the owner selected for Gemini, and ask the owner if a task specifically requires Claude.
- **Parallel worktrees:** Because Claude and Gemini may work concurrently in separate worktrees, check `git status` and `origin/main` before updating shared tracking/release files (`PROGRESS.md`, `CHANGELOG.md`, `docs/roadmap.json`, `package.json`) so statuses and monotonic release versions stay conflict-free.

## Sync Status

- **Source:** `CLAUDE.md`
- **Last synced:** `2026-12-10`
- **CLAUDE.md commit:** `fada7e4`
- **CLAUDE.md SHA-256:** `0776505cebb47454343fc1310dcbb8df061244ba686bd9d75a14b76f57b6411e`
