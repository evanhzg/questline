# Changelog

Versions follow the plan in `PROGRESS.md`. Finishing task 0.N gives version 0.N.0.
A small change or a design update inside a finished task is a patch release, 0.N.x. It never changes the plan or adds a plan task.

Package versions follow the newest task that touched each package. A patch such as 0.4.3 labels a change in the area of task 0.4 and does not lower a package version.

## 0.10.0

Deployed on the VPS behind nginx with HTTPS. Sign-in, task creation and editing work on the live site. A nightly database backup keeps about two weeks of dumps on the server.

## 0.8.2

Deploy files fit a shared server: web on port 3800 and MCP on 3801, no firewall or default-site steps, `bootstrap.sh` does not upgrade installed packages, and the nginx upgrade map has its own name.

## 0.8.1

Deploy: `deploy.sh` health check follows `MCP_PORT`, so the app can run on other ports on a shared server.

## 0.8.0

Sign-in test on the VPS: `claude` and `agy` both install, sign in and answer on the VPS, so the AI runner can use them there. No code changes.

## 0.7.1

Status line checked against a real Claude Code session on the owner's laptop: `rate_limits.five_hour` and `seven_day` carry the percentages and reset times as the plan assumed, and the weekly reset matches the Pro reset. The local log now skips a reading that repeats the last one, since Claude Code can run the script twice for one redraw.

## 0.7.0

Usage feed: the status-line script posts the 5-hour and weekly Pro usage to Questline, one reading a minute, and keeps a local log. New `/api/usage` endpoint and a device-token command.

## 0.6.0

MCP server for an AI client: read tools, task proposals that wait for review, and comments tagged as the AI's. Access by device token.

## 0.5.0

Live updates over Socket.IO, one room per account.

## 0.4.3

Navy theme and a cleaner logo.

- Light or navy theme, from a button in the header and on the sign-in page. It follows your system until you choose, remembers your choice in this browser, and has no flash on load.
- The logo is now a vector traced from the owner's compass rose, with a transparent background and clean edges. Gold, black and white versions, an app icon, and a simpler mark for small favicons.
- Web icons and the manifest colour use the navy tile. Old purple logo files were removed.
- The due date column is wide enough for the year.
- New fonts: Source Sans 3 for text and Marcellus for the name beside the logo and for page titles. Atkinson Hyperlegible Next was removed.

## 0.4.2

Professional redesign of the web app.

- Calmer look: one typeface, thin lines, quiet colour. Gold is kept for finished work and the logo.
- Task details open in a side panel instead of expanding the row.
- Status filter shows a count per status.
- Keyboard: `n` for a new task, arrow keys between titles, `Esc` closes details.
- New sign-in page with the compass logo.

## 0.4.1

Playful redesign of the web app (replaced by 0.4.2).

## 0.4.0

Task table with inline editing, comments and history, and the Steam sign-in callback.

## 0.3.1

An invite can no longer be used twice by sign-ins that arrive at the same moment: only one of them creates an account.

## 0.3.0

Steam sign-in check, session tokens and the invite-only rules.

## 0.2.1

Row-level security on every account-owned table, enforced once the app logs in as the restricted `questline_app` role (`deploy/app-role.sh`). The web app and MCP server name the account on each database transaction. A seed adds the game list, and a separate demo seed adds fake players for development only. `pnpm test` now runs the database tests when the connection strings are set. Live on the VPS since 2026-12-07.

## 0.2.0

Database schema and first migration.

## 0.1.0

Monorepo, lint, CI template and secret scan.
