# Changelog

Versions follow the plan in `PROGRESS.md`. Finishing task 0.N gives version 0.N.0.
A small change or a design update inside a finished task is a patch release, 0.N.x. It never changes the plan or adds a plan task.

Package versions follow the newest task that touched each package. A patch such as 0.4.3 labels a change in the area of task 0.4 and does not lower a package version.

The release version only goes up: a task finished after a later one (for example 2.5 after Phase 3) takes the next minor above the newest entry, and its entry says "Task P.N, finished late". The roadmap gives each done step its release (`release` in `docs/roadmap.json`; without it, the task id plus `.0`).

The release version is the newest entry below. It lives in the root `package.json`, and the site shows it. Each new entry bumps it; a web test fails if they differ.

## 7.13.0

Task 6.2, session 1 of 2: the demo pipeline, parsing in the desktop agent. Built by Claude (Opus 5.5 high), as planned. Session 2 builds the server's per-round tables and figures by map and side.

- **The agent reads each match's demo on your PC** (`desktop/README.md`, CS2 demos) with demoparser2 and sends Questline the round events, never the demo: kills and deaths with positions and places, damage capped at the health left, grenades where they went off, flashes, the bomb and its site, trades (a teammate avenging within 5 seconds), and every player's place every 5 seconds. Warmup, restarts and restored rounds are left out, and teams are followed across the halftime swap. A notification gives your line, and `/coach` shows the match with a demo tag, KAST and opening duels.
- **Where demos come from.** FACEIT's demo links now need a separate Downloads API token, given on application, so the agent reads the demo you download from the match room (Downloads, `1-<match>-1-1.dem.gz` or `.zst`). Once the server has `FACEIT_DOWNLOADS_TOKEN`, it hands the agent FACEIT's links for your matches of the last 14 days. Premier and Competitive: CS2's replays folder, after Download in the game's Watch tab; such a match appears on `/coach` as Matchmaking with your line from the demo.
- **The server** (`POST /api/cs2/demos` with the device token, gzip; migration `0032_cs2_demos`) checks every body against the format's limits. It keeps a demo only if you played in it, one per match under row-level security, with your line by rules (`@questline/cs2`: K-D, ADR, HS %, KAST, opening duels, trades, clutches, multi-kills, utility damage, enemies flashed). A FACEIT match not listed yet triggers a FACEIT check, else the agent tries again every 15 minutes for two days. In the data export.
- **Choices, assumed and waiting on the owner's card**: FACEIT from Downloads with FACEIT's own route ready, all ten players kept with Steam ID and name, positions every 5 seconds, demo files left in place.
- **Checks.** On a real FACEIT demo (de_anubis, 13-4): read in 4 to 5 seconds with 0.5 GB of memory, 151 KB of events (48 KB as stored). Kills, deaths, ADR and headshots equal the game's own scoreboard for all ten players, and utility damage for nine. Sent end to end from the agent to a local server and database, once as FACEIT and once as a replay name, and shown on `/coach` in a browser. Unit tests on the format, the builder (warmup, restarts, a restored round, halftime, damage cap, trades, bomb site), the rules and the file names. Agent tests: reading, sending, retrying, folders, the watcher and FACEIT's route. Database tests through the app's role: a Valve match made once, a FACEIT demo added to its match, later and checked, refused when you did not play, private to you, and FACEIT links only for recent matches without a demo. FACEIT's Downloads API is untested against FACEIT (no token yet). Premier demos are untested on a real one (none on this PC); Premier and Competitive are not told apart yet.

## 7.12.0

Task 6.1, finished late: FACEIT, Leetify and Valve ingest, the first CS2 task. Phase 6 estimated with it (owner's request, 2026-12-11): 6.1 and 6.2 by Claude (Opus 5.5 high, 4 to 6% and 6 to 8% of the week), 6.3 by Gemini, 6.4 by Claude (3 to 4%). Owner's choices on the card (2026-12-11): FACEIT and Leetify without Steam's match codes, Leetify live with its mark, every hour, every member.

- **Matches arrive on their own.** Every hour the web server looks for each member's new FACEIT matches, as that member under row-level security (`cs2_due_accounts()` names whose turn it is and nothing else). Each member's FACEIT is found from their Steam ID; each new match keeps their own line (kills, deaths, assists, K/D, ADR, HS %, MVPs, rounds, score own side first, win or loss) and the Elo after it; Elo over time goes to the metrics. A failing check is noted on the link (migration `0031_cs2`: `Cs2Link`, `Cs2Match`). Check now in Settings looks at once (once a minute at most).
- **Leetify, by its rules**: aim, utility, positioning, clutch, opening, Premier rank and the last five matches (Premier included) shown live on `/coach`, cached 6 hours in memory (its limit is 8), never stored, its numbers as given, with "Data Provided by Leetify" and View on Leetify.
- **`/coach`**: matches read, win rate and FACEIT Elo, Recent matches (live: a new match refreshes the page), Leetify, then the weekly report preview until 6.4.
- **Settings > Account > Linked accounts**: FACEIT as found, and Check now. In the data export.
- **Off without a key**: the server reads `FACEIT_API_KEY` and `LEETIFY_API_KEY`; with neither, nothing is called. `CS2_POLL_MINUTES` and `CS2_MEMBERS=owner` change the pace and who is read.
- **Checks.** Unit tests on recorded answers of FACEIT (player, history, the member's line) and Leetify (ratings, its cache). Database tests through the app's role: new matches read once with the Elo, matches private to their member, whose turn it is, a failing source noted. In a browser on a production build: `/coach` with seeded matches and Settings. Against the real APIs with the owner's keys: FACEIT found the owner from their Steam ID and every stat of a real match was read; Leetify gave the ratings, Premier rank and last matches. That run moved the first look back from 30 to 90 days (the newest FACEIT match was 31 days old) and shortened Leetify's figures for reading (82.6391 shows 82.6, never rescaled).

## 7.11.0

Task 7.8, finished late: profile pages and account settings. Built by Claude (Opus 5.5) at the owner's request instead of Gemini. Choices on the owner's card (2026-12-11) are the Steam name and picture, profiles open to every member, and a handle that can change any time.

- **Your Steam name and picture.** At each sign-in Questline reads your public Steam profile (no key, in the background: sign-in never waits on Steam). The picture shows in the menu, on your profile and to your friends; only a picture from Steam's own image hosts is kept. Your display name follows Steam's until you type your own; **Use Steam name** goes back.
- **Renaming**: a display name (1 to 32 characters) and a unique **@handle** (3 to 20 of a-z, 0-9 and _; a few reserved), changeable any time. Members who joined before got `player` and the end of their Steam ID; a new member gets a placeholder until they pick one (migration `0030_profiles`).
- **Profile pages, `/u/<handle>`**: yours shows your picture, name, handle and, friend by friend, exactly what each one sees of you; a friend's shows what they share with you; any other member's shows their name, picture, handle and when they joined, never what they track. A block, either way, gives Not found, as for a handle that does not exist (`member_profile()` gives nothing else of the account). Friends' names and faces link to their profiles everywhere (`/friends`, game pages, Home).
- **Settings > Account, regrouped**: Profile (picture, name, handle), Linked accounts (Steam with Refresh name and picture, your Activision ID, your Minecraft players), Connected apps, Devices, then your data (export, delete).
- Rows of choice buttons wrap on a narrow screen instead of widening the page.
- **Checks.** Unit tests for reading the Steam profile, picture hosts, names and handles. Database tests through the app's restricted role: the Steam name is followed until you type yours, Steam being down changes nothing, a handle belongs to one account, any member sees a profile's name and picture but only a friend sees what is shared with them, and a block hides it both ways. The migration was run over existing accounts, two with the same Steam ID ending. In a browser on a production build: your profile and its per-friend preview, a friend's profile, a stranger's (name only), Not found across a block, and renaming (saved, refused format, taken handle). Typecheck, lint, every test against Postgres 17 and the build pass.

## 7.10.0

Task 7.7, finished late: friends, redesigned and wired in. Friends were invite links and a preview page; now they are real, and you choose, item by item, what each friend sees. Choices on the owner's card (2026-12-11) follow the recommended options: friends through invites and friend links, members who joined before become the owner's friends, friends see a name, a face and an online dot, and a shared game shows its headline figures.

- **Friends** (`Friendship`, migration `0029_friends`): an invite now makes its sender and the new member friends; a **friend link** (one use, 7 days, shown once) joins two members already on Questline; nobody sees a list of all members. Remove ends sharing both ways; **Block** also hides you from them, only you can lift it, and no link joins you again. Members who joined before 7.7 (all through the owner's invites) became the owner's friends, sharing nothing.
- **Sharing, item by item, off by default**: your free time, each game, and any open quest as a goal, per friend, one tap each. Friends never read your progress: each member's own session writes a **share card** (`ShareCard`) with the figures of what they share, rewritten 30 s after their data changes and on Home and `/friends`. The database decides who reads what: a friend reads a card only while it is shared with them and they are friends; a share can only go to a friend; nobody writes another's cards or shares; a friend's account is read only through `friend_accounts()`, which gives their name and, unless they hide it, when they were last on.
- **Presence**: a friend's dot is green while they have Questline open (the live connection), and **Show me online** turns yours off. Pages redraw live when a friend comes online, shares something or stops.
- **`/friends`, redesigned** in place of the preview: a card per friend with what they share (a game's figures and meter, a 24-hour free-time bar, a goal with its steps), what you share with them as chips, Friend link and Invite, Remove and Block, and your blocked list.
- **Across the app**: a game page shows the friends who share that game with you, their figures beside yours (COD, GTA 6, every Minecraft pack); Home shows who is online and what friends shared since you last looked. A friend link opened signed out comes back to it after Steam.
- **Checks.** Database tests through the app's restricted role: each account sees only its own friends; shares go only to friends, straight to the table too; a friend reads only the cards shared with them; nobody writes another's cards or shares; links are one use and never your own; hiding presence; removing ends sharing both ways; blocking cannot be undone by the blocked one and no link rejoins; a deleted account takes its friendships, links and cards. The invite sign-up makes friends; the migration's backfill was run on a database with members from before it. Presence in the live gateway. In a browser on a production build: sharing, live presence between two signed-in friends, what each one sees, the game-page row and Home's news. Typecheck, lint, every test against Postgres 17 and the build pass.

## 7.9.1

Plan: two more Phase 7 tasks, at the owner's request (2026-12-11); Phase 7 now runs weeks 18 to 20.

- **7.7 Friends, redesigned and wired in** (Claude, Opus 5.5 high, 2 sessions, 6 to 8% of the week): real friends from accepted invites with requests, remove and block; sharing per friend and per item, off by default, read through row-level security; presence; a redesigned `/friends` page in place of the preview; friends' shared progress on the game pages and Home. Its sharing policies are why Claude takes it.
- **7.8 Profile pages and account settings** (Gemini 4 Hydrogen high, 1 session, after 7.7; Claude's review about 1%): your profile page and what each friend sees of it, a display name and a unique handle, and Settings > Account regrouped.
- The Phase 7 gate adds: a friend sees only what you shared with them. 8.5, playing together, now builds on 7.7.

## 7.9.0

Task 7.6, finished late: Questline in the Claude app. The MCP server is a custom connector with OAuth sign-in, so you (and each friend, in their own Claude) can talk to your quests from the Claude app on your phone or PC.

- **Add it in Claude** under Customize, Connectors, with `https://<Questline>/mcp`. Claude finds the sign-in by itself: Steam, then a consent screen that names the app, what it may do and where it returns to, with Allow and Deny. Settings, Account lists connected apps, with Disconnect.
- **An OAuth 2.1 server in the web app**, as the MCP authorization spec asks: protected resource metadata (RFC 9728) and the 401 challenge that points to it, server metadata (RFC 8414), PKCE S256 only, tokens only for this MCP server (`resource`, RFC 8707), Client ID Metadata Documents (fetched from public addresses only, no redirects, small and quick) and dynamic registration (RFC 7591, a signed client id, nothing stored), `iss` on the callback (RFC 9207), and revocation (RFC 7009). Access tokens last an hour; refresh tokens 30 days, renewed on each use, and a refresh token used twice ends the connection. Only hashes are kept (`OAuthGrant`, migration 0028, scoped by account with row-level security).
- **The MCP server** takes these tokens beside device tokens: the account comes from the token, an expired, revoked or foreign token gets 401 with the challenge, and a connected app has no AI run to claim. Changes it suggests go through your autonomy levels like any AI change. A read-only scope leaves out the tools that change anything.
- **Sign-in comes back** to the consent screen after Steam (only an `/oauth/authorize` address).
- **Checks.** Unit tests for discovery, clients, callbacks, address checks and the consent ticket; database tests for codes, PKCE, rotation, reuse, expiry, revocation and connected apps per account; MCP tests for OAuth tokens (account, expiry, resource, read only, run header). The official MCP SDK client ran the whole flow against local servers: discovery, registration, consent, code, tokens, tools, refresh. Not yet tried from the Claude app itself.

## 7.8.1

- The Windows agent loads Antigravity's gate from a relative path too: the "Agent release" workflow's start check passes one, and failed, so `agent-v7.8.0` was never published and the site's Download for Windows link led nowhere. Released as `agent-v7.8.1`, which the link now names.

## 7.8.0

Task 7.5, finished late: a friend's AI on their own plan, on their PC. With 7.5.0 (their API key), each friend now picks how their AI runs, and the owner's plans run only the owner's jobs.

- **My plan, on my PC** on `/settings` > Your AI, beside Rules only and My API key. A dot shows whether the friend's desktop agent asked in the last 3 minutes, with the jobs waiting for it, and Test my PC queues a small job for it.
- **`questline-agent.exe`**, one Windows program with nothing else to install (owner's choice, 2026-12-11): Download for Windows and Connect my PC on `/settings`; the agent asks once for the connection code (the site's address and a new desktop token) and keeps it in `%APPDATA%\Questline`. It is a Node single executable with the job prompts packed in (`desktop/src/exe.ts`, `desktop/scripts/build-exe.mjs`), built on Windows and published as a GitHub release `agent-v<version>` by the new "Agent release" workflow, like the mod's jar. It is unsigned: Windows warns on first start. `pnpm --filter @questline/desktop ai` still runs it from the repository.
- **The desktop agent's AI runner** (`desktop/src/ai.ts`): it asks Questline every 15 seconds for the friend's jobs with its desktop token, runs each with Claude Code or Antigravity signed in on that PC (owner's choice: both), and sends the result. Claude Code refuses to run on an API key. A job takes its own Claude model when Claude Code is free, else Antigravity at the same effort; under Antigravity, the runner's gate (run by the exe itself) allows only that job's Questline tools. Antigravity starts directly on Windows (the runner's `script` pseudo-terminal is Linux's), and the runner passes Windows' own variables (`APPDATA`, `USERPROFILE`...) so both apps find their sign-ins. Their own use comes first: Claude Code takes no job while their plan is above 80% of its 5-hour window or 70% of its week, as it last reported; Antigravity rests an hour after a quota refusal (owner's choice).
- **On the server** (`/api/agent/ai/claim`, `/api/agent/ai/<run>/finish`, `apps/web/lib/pcRuns.ts`): only a friend whose AI is My plan, on my PC is served, never the owner and never a friend on rules or a key, and only their own jobs (ping, ask, nightly plan). Each job comes with an MCP token for that run on the friend's account only, deleted when the result comes back (or after 2 hours). Jobs wait for the PC with no time limit (owner's choice). The agent says which apps can take a job now, and the server picks the route. Runs are marked as paid by the PC (`AiRun.paidBy` = `pc`).
- Each AI job now has exactly one place it can run: the owner's runner for the owner, the key runner for a friend's key, the friend's PC for their plan.
- **Checks.** Database tests: who is served, the run's token and its account, another account cannot report a run, jobs that keep waiting, the Antigravity route, the PC's state and the test job. Unit tests for the agent: the own-use rule for both apps, running and reporting a job, a refusal said once, an unknown job reported, the connection code. The exe was built and started on a Windows 11 PC: it took a code, unpacked its files, found Claude Code, and its gate allowed a Questline tool and refused a shell command. Typecheck, lint, every test against Postgres 17 and the web build pass. No real job run on a friend's PC yet.

## 7.7.0

Task 7.4, finished late: ledger dashboard — acceptance per job and area, usage per accepted change, estimate accuracy, and overridden proposals with your reasons (owner confirmed all three choices via Pane; Gemini 4 Hydrogen Medium).

- **Ledger aggregation (`apps/web/lib/ledger.ts`).** `loadLedger` and `summarizeLedger` read `AiRun`, `Proposal`, `Block`, `Task`, `Account.autonomy` and `MetricSnapshot` (`pace:*`) under `asAccount` (RLS) over a 7, 30 or 90-day window (default 30): acceptance rate and runs per job, acceptance and autonomy level per area, week % / USD / tokens per accepted change, estimate accuracy (within ±25% or ±10 min of completed task estimates plus `pace:*` snapshots), and overridden proposals (rejected, undone, edited or partial, with written reasons and edit/undo notes).
- **Ledger page, API & navigation (`/ledger`, `/api/ai/ledger`).** Added **Ledger** to the main navigation rail (`apps/web/lib/nav.ts`, `Icon.tsx`), linked from the live rail's **Recent ledger** (`AiBudget.tsx`) and **Settings › AI autonomy** (`settings/page.tsx`). `LedgerDashboard` provides 7 / 30 / 90 day switching and a **With reason only** filter on overrides.
- **Checks.** Unit tests (`ledger.test.ts`), `typecheck`, full `@questline/web` tests, `next build`, `roadmap:check`, and `prettier --check .` pass. Postgres DB tests (`ledger.test.ts` RLS check) run in CI; page not opened in a browser locally.

## 7.6.0

Task 7.3, finished late: weekly estimate recalibration — rules-only pace per kind of step, applied through the autonomy gate (owner confirmed all three choices via Pane; Gemini 4 Hydrogen High).

- **Pace per kind of step (`@questline/planner/recalibrate`).** `measureStepPace` reads the last 28 days of check-ins (`doneMin`), partly done blocks, and `PlaySession` overlaps via `sessionMinutes`, grouping completed tasks by area and step keyword (`drill`, `camo`, `build`, `grind`, `quest`, `chore`), falling back to the area when a sub-kind has fewer than 3 samples. `buildRecalibration` scales open task estimates when they shift by at least 15% and 10 minutes (rounded to 5 minutes, floor 15, respecting minutes already spent on partly done blocks).
- **Autonomy gate, snapshots and 7.2 link (`@questline/planner/recalibrate-store`, `evolution-store.ts`).** `recalibrateEstimates` records `pace:*` snapshots in `MetricSnapshot`, submits `set_estimate` changes through 7.1's `submitChanges` (applying at once with Undo at L2, waiting at L1 or on locked tasks), and re-packs the week (`packPlan`) when L2 updates estimates. `scanEvolutionSignals` now uses `measureStepPace` so 7.2's Acceleration signal reads the same measured pace.
- **Weekly runner job & CLI (`apps/runner`).** `nightly` runs `weeklyRecalibrate` on Sunday after 03:00 (with a 6-day cooldown and catch-up if missed), and `runner recalibrate` runs a scan on demand.
- **No compounding (Claude's review).** A finished quest stays in the 28-day window for four weekly runs, so the same ratio would have scaled an open quest again each week (60, 90, 135, …). A quest that a recalibration already touched inside the window (applied, waiting, turned down or undone) is now left alone; a database test covers the next week.
- **Checks.** Unit tests for step classification, partly done blocks, `PlaySession` overlap, floor protection, and Sunday/cooldown scheduling; typecheck and tests pass for `@questline/planner`, `@questline/runner`, and `@questline/web` (`version` & `roadmap` checks). Postgres DB tests (`recalibrate-store.test.ts`) run in CI.

## 7.5.0

Task 7.5, first session: friends' own AI on their API key. The second session, their plan on their PC, comes next.

- **Your AI, for friends** on `/settings`: Rules only (the default) or My API key. A friend pastes their Anthropic key once. The server seals it at once with the key runner's public key (`@questline/ai/keys`: X25519, HKDF-SHA256, AES-256-GCM), so the website cannot read it back; the page shows only its last four characters, with Remove. A monthly cap of $5 by default, $1 to $100 (owner's choices, 2026-12-11), with a meter of this month's spend, and Test my key, which runs a small job and shows how it went. The owner's own AI settings are unchanged; friends no longer see the owner's usage and plan sections.
- **A separate key runner** (`questline-key-runner`, user `questline-keys`, `apps/runner/src/key-runner.ts`). It takes only friends who chose their key (`key_accounts()`, never the owner), and only their own jobs (ping, ask, nightly plan). It runs Claude Code with `--bare` and the friend's key only, and fails the run if Claude reports any other sign-in. Each run gets a throwaway home and a MCP token on the friend's account only, deleted after the run. It may spend at most what is left of the cap (`--max-budget-usd`); at the cap, the run fails with the reason. Runs are marked as paid by the key (`AiRun.paidBy`).
- **Your plans keep refusing anyone else's job**: the owner's runner reads and claims only the owner's runs, now covered by a test that a friend's queued run is neither seen nor claimable.
- **Invites.** Any member can make an invite link on `/friends`: one person, 7 days, at most 5 open at once (owner's choice). Only a hash of the code is kept.
- **Server.** `deploy.sh` now runs `deploy/key-runner.sh`: the user, a root-owned copy of the tested Claude Code, the key pair made once (public key in `questline.env`, private key in `/etc/questline/key-runner.env`, root and `questline-keys` only), then starts the service. See `deploy/README.md`, Friends' own AI.
- Database: migration 0027 (`Account.aiKeyHint`, `Account.aiCapUsd`, `AiRun.paidBy`, `key_accounts()`).
- **Checks.** Unit tests for sealing (wrong key, tampering, base64 keys), the cap and the key guard in Claude's stream; database tests for the key runner (the friend's key used, never the owner's or a rules-only friend's, token deleted, cap, refused jobs), the owner runner's refusal, saving and removing a key, the test button and invites. A real `claude --bare` run with a fake key failed on Anthropic's refusal, without touching this PC's sign-in. Not run with a real friend's key yet.

## 7.2.0

Task 7.2: Evolution signals — plateau, acceleration, fatigue and drift, detected by rules and proposed with cited evidence (owner confirmed all four design choices via Pane; Gemini 4 Hydrogen High).

- **Rules-only detection (`@questline/planner/evolution`).** Four detectors read `MetricSnapshot`, `PlaySession`, `Block` check-ins/skips and open `Task` rows with zero AI calls: **Plateau** (flat two-week metric despite practice -> new drill task), **Acceleration** (pace 25%+ faster than estimates across completed quests, or supplied `paceByArea` from 7.3 -> goals pulled forward), **Fatigue** (shorter sessions, skipped blocks, late-night play -> softer Planner Tuning and re-plan), and **Drift** (significant time in an untracked game or project while quests wait -> asks whether goals changed).
- **Store, validator and cooldowns (`@questline/planner/evolution-store`).** `scanEvolutionSignals` writes `Proposal` rows under `asAccount` (RLS) with per-signal cooldowns (3 days for fatigue, 7 days for the rest) and deduplication. `decideEvolution` validates each choice atomically, applies task/tuning updates with `Revision` entries (`actor: "RULE"`), and re-packs the week when needed.
- **Runner nightly scan & CLI.** `nightly` scans once a day after 03:00 right after the re-plan (owner's choice), and `runner evolution` runs a scan on demand.
- **Planner & Home card (`/planner`, `/`, `/api/evolution`).** `EvolutionSignals` shows pending signals with their cited evidence metrics, signal-specific controls (edit drill, pull goals forward, soften tuning, or Drift's **Add quest & re-plan** / **Keep current goals**), a **Check signals** button on `/planner`, live Socket.IO updates, and a badge on Planner in the nav rail.
- **Checks.** Unit tests for all four detectors, cooldown/ops guards, API validation and task-proposal filtering; typecheck and tests pass across `@questline/planner`, `@questline/runner`, `@questline/mcp` and `@questline/web`. Database tests (need migrated Postgres, run in CI) and opening the page in a browser were not run locally.

## 7.1.0

Task 7.1: autonomy levels L2 and L3. You choose how much the AI may change on its own, area by area.

- **A level per area** on `/settings` > AI autonomy: the planner, each game shown, and any other game or project your quests name. L0 Observe (nothing is written), L1 Suggest (every change waits for you), L2 Assist (estimates, goals inside blocks and new subtasks apply at once, with an Undo; the rest waits), L3 Autopilot (everything applies, up to a daily budget per area, 20 by default; past it, changes wait). The planner and the Minecraft packs start at L2, since the nightly goals and the tailored walkthrough already applied at once; everything else starts at L1 (owner, 2026-12-11). Each row shows two weeks of acceptance as a bar.
- **Locked quests.** A padlock on each quest: the AI's changes to a locked quest always wait for you, at any level.
- **One gate for every AI change** (`@questline/planner/autonomy`, `submitChanges`): it finds each change's area, reads its level, and applies it, keeps it waiting, or turns it down. The MCP server's `propose_tasks` and the nightly goal pass go through it, and a new `propose_changes` tool lets the AI add subtasks, set estimates and edit a quest. The tailored walkthrough runs only while its pack is at L2 or up. Weekly estimate recalibration (7.3) will use the same gate.
- **Done by the AI** on Quests: one folded line with what the AI changed on its own in the last two days, each with Undo. An Undo leaves alone anything changed since. The review cards also show subtasks, estimates and edits beside new quests, and the area they belong to.
- **Daily digest** at 08:00 your time, on days the AI changed something on its own: a notification (in-app, Web Push, ntfy) with the count per area, which opens Done by the AI.
- **Promotion suggestion.** After two weeks at a level with 80% or more of its changes kept (at least 10), the area's row offers Move to the next level, or Not now (asked again two weeks later).
- Database: migration 0026 (`Account.autonomy`, `Task.locked`, `Task.parentId` for subtasks, `Proposal.area`, with the area filled in for earlier proposals).
- **Checks.** Unit tests for the gate, areas, settings, promotion and the digest; database tests for applying, waiting, refusing, undoing, acceptance, the MCP tools at each level and reviewing mixed proposals; typecheck, lint and every test pass against Postgres 17. Not opened in a browser.

## 5.17.2

Phase 7 (autonomy and evolution) is planned: who builds each task, on which model, and what it should cost (owner, 2026-12-11). Nothing in the app changes.

- **Claude, Opus 5.5 high:** 7.1 autonomy levels L2 and L3 (first: the gate needs an area at L2 for two weeks), then 7.6 the Claude-app connector with OAuth, then 7.5 friends' own AI (two sessions: their API key, then their plan on their PC). About 12 to 16% of the Claude week, plus about 3% for reviews.
- **Gemini, through `agy`:** 7.3 weekly estimate recalibration and 7.2 evolution signals on Gemini 4 Hydrogen (High), then 7.4 the ledger dashboard on Gemini 4 Hydrogen (Medium) once 7.1 is merged, and a research note for 7.6 on Gemini 4 Carbon (Medium). Claude reviews, merges and deploys each pull request.
- `PROGRESS.md` gains the Phase 7 table (who, model, effort, estimate, order) and the two lanes; `docs/roadmap.json` records each step's agent, model and effort; `GEMINI.md` says to run on the `agy` model the table names.

## 5.17.1

A design update of the Minecraft pages (5.7 to 5.17): fewer links and less text, designed widgets, and marks for what matters.

- **Minecraft is one menu entry.** It opens the walkthrough of your first pack shown and carries every pack's review count. On every Minecraft page, a header shows the pack you are on with a progress ring (quests done of all), the other packs you show as pills that keep the section you are in, and four section tiles with a figure each: Walkthrough, Builds (count and how many in 3D), Quest book or Advancements (done of all), Mod (version).
- **Walkthrough.** A Now panel first: the step to play, its lines to do as a checklist, one main button, its build with a picture and Ghost in game, and what to bring as have/need bars (green when you have enough, amber when short). Below, Your route: the chapters as a strip of tiles (done, here, to come) and one chapter at a time, its finished steps folded into one line. A step's row is its title, its time and small marks: 3D, Key (a checkpoint), ! (a warning), AI, Optional, Secret, with a legend. Opened, what to do on the left and what to bring and build on the right; Why and the quest book link stay out of the way. Search looks through every chapter at once.
- **Builds as a gallery.** The builds of your next steps first, as big cards marked Now, Next step or In N steps, 3D or No 3D yet. Then the library as tiles, each with a picture of its model, with kind chips (counts) and Only 3D. The AI's drafts and models waiting for the owner fold into one banner.
- **A build's page.** The kind, size and block count above its name, a chip to the step where it pays off, the 3D view, and widgets beside it: In game (Ghost where I look), To gather, Parts and cost. The steps to build it as numbered cards; the owner's upload and capture tools fold into Model tools.
- **Pictures of the builds.** `GET /api/atmons/models/<key>/thumb` draws a model as a small isometric SVG on the server (visible faces only, coloured by material, coarser for big builds), kept by the browser until the model changes.
- **Checks.** Unit tests for the menu entry, the step marks, the builds of your next steps and the pictures; typecheck, web tests and the production build pass. Tried in headless Chromium with sample data at desktop and phone widths (walkthrough, search, chapter strip, builds, filters, review banner); the build page was not opened, as it needs the database.

## 5.17.0

Task 5.17: Multi-pack Minecraft (Vanilla, ATM10 TTS, Homestead, All of Create) and nested navigation with icons.

- **Four new Minecraft packs alongside All the Mons.** `/mc/vanilla`, `/mc/atm10tts`, `/mc/homestead` and `/mc/allofcreate` each get the full set of screens: quest book or advancements, pathfinder route, interactive Default & For you walkthrough, builds library and 3D build pages. `/atmons/...` stays as before, and Questline Link's download page is shared at `/minecraft/mod` (`/atmons/download` stays working).
- **Built-in Vanilla 1.21.1 advancements.** `quests:import -- --pack vanilla` loads Minecraft Vanilla's five advancement tabs (Minecraft, Nether, The End, Adventure, Husbandry) with parent dependencies and EN/FR text straight from the adapter, without needing modpack files. `blocks:import` and `library:import` accept `--pack <key>` (keeping only vanilla-block classics for `vanilla`).
- **Per-pack goals, settings and runner jobs.** `Account.mcGoals` (migration `0025_mc_goals`) stores each pack's pathfinder goal independently (keeping `atmonsGoal` backward-compatible). Each pack has its own toggle in Settings › Games shown, its own card and tab on Home, `?pack=<key>` across `/api/atmons/...`, and automatic runner coverage (`translate`, `walkthrough`, `builds`, `structure`, `tailor`) for every loaded pack.
- **Nested navigation with icons and single-open accordion.** Under **Minecraft**, each visible pack is a collapsible sub-group with its own icon (Pokéball, pickaxe, sky star, house, flywheel) opening its three sub-sub pages (Quest book / Advancements, Walkthrough, Builds) — each with an icon too — plus **Mod**. At most one sub-group stays open at a time in both the desktop rail and the mobile More sheet, with per-pack Builds review counts rolled up when closed.
- **Checks.** Unit tests for the pack registry, Vanilla 1.21.1 advancement graph and EN/FR walkthrough, and nested nav filtering/accordion/active matching; database test for multi-pack `mcGoals` isolation (runs in CI); full workspace typecheck, tests and production web build pass. Not opened in a browser or live server yet.

## 5.16.2

The 3D view of a build (5.11) answers a click, on the build pages and in the walkthrough:

- **Click a block** to light up every block like it (the same block, whichever way it faces): the rest of the build dims, and each one is tinted with an outline seen through the build, so the hidden ones show too. The clicked one has its own brighter outline.
- **A card follows the clicked block** as you turn, zoom and move the view: its name, its id, the mod it comes from, how many the build has (and how many up to the layer shown, layer by layer), its layer, its position and its state (facing, half, axis...). It stays inside the view, and hides while the block is behind you.
- **Clicking empty space or anywhere outside the view, or Escape, puts it away.** A drag, a pan, a pinch or a zoom never counts as a click. Stepping below the clicked block's layer puts it away too.
- **Checks.** Unit tests for the picking (straight, slanted, through hidden layers), the matching and the card's facts; tried in headless Chromium on a sample build: click, turn, zoom, Escape, click away, click outside, layer by layer.

## 5.16.1

Questline Link has a download page: **Minecraft › Mod** (`/atmons/download`).

- **The jar of the current version**, with what it needs (Minecraft and NeoForge), its release notes and every earlier version. While a new version is still being published, the page says so and points to the earlier ones.
- **How to install it**, on your own game (the mods folder, joining, linking your player, which it says is already done when it is) and on the server (the file, a token, the config). In English and French, as the account's language.
- **Published by GitHub Actions.** The "Mod release" workflow builds the mod (its tests included) each time its version on main has no release yet, and publishes the jar as the GitHub release `mod-v<version>`. The page reads the version from the mod's `gradle.properties` when the site is built.

## 5.16.0

Task 5.16: 3D builds in the tailored walkthrough, and a walkthrough that is easier to follow. Questline Link 5.16.0.

- **Builds in 3D, in the step.** A step that needs a build lists it with its kind; one with a 3D model opens in the step itself (View in 3D), with what to gather, without leaving the walkthrough. three.js loads with the first model opened, never with the page (`GET /api/atmons/models/<key>`).
- **Ghost in game.** Each build with a model has a button that sends its ghost to your linked Minecraft players: Questline Link asks every 10 seconds for its online linked players and places it where the player looks, as `/ql ghost <key>` does, and says it came from Questline. A ghost asked for while you are offline waits a day for your next login; the newest one per player wins. No linked player: the button says how to link one. Table `GhostRequest` (migration 0024): the account writes, and only the server its player is linked on reads and takes it (`POST /api/atmons/ghost`, `POST /api/minecraft/ghosts`).
- **Up next.** At the top of both views, the next step that counts (not optional, not done): its chapter, where it stands (step 12 of 340), time, quests left, what to bring, its first lines to do, and buttons to open it, mark it done and send its build's ghost. The step after it is named. Its row and chapter are marked in the list (Up next, You are here).
- **A bar that stays in reach.** Search, filter chips (hide done, optional, secrets), Go to chapter with each chapter's progress, and Next step, sticky while you scroll (not on phones). An empty result offers to clear the search and filters.
- **Steps, clearer.** Tags under the title (Up next, added or moved by the AI, optional, secret, ready, blocked) and figures on the right (quests done, builds, time). An open step puts what to do on the left (Do, Why, details, the quest book) and what to bring and build on the right, each item with its count and how many you hold. The address names the step you opened (`#step-<id>`), so a link opens it.
- **Checks.** Unit tests for Up next, the request and delivery input, and the mod's delivery parsing; the web app builds. Not run in a browser or a game yet; the database tests run in CI.
- **Assumed, owner to confirm:** the button sends to every linked player of the account; a day to deliver; Up next counts only steps that are not optional; the sticky bar.

## 5.15.1

The AI's 3D models (5.12) follow the owner's answers to the choice card (2026-12-10), in place of the defaults 5.12.0 assumed:

- **Which builds:** every build but a real one (from an open-source project) and the owner's own upload or capture, so the models Questline drew are asked too, after the builds with no model and those with their machines in a row. A proposal says which it replaces ("in place of the model Questline drew").
- **Limits:** the same as any structure, 64 blocks a side and 32,768 blocks (it was 32 and 4,096).
- **Confirmed as built:** shapes (boxes, shells, lines, blocks) over the pack's blocks, and Sonnet at medium.

## 5.15.0

Task 5.15: Ghost structures in game (numbered 5.13 until 5.13.1). Questline Link 5.15.0.

- **A ghost of any build with a 3D model.** `/ql ghost <build key>` places a see-through copy of the library build where you look, for you alone: nothing to collide with, nothing changed in the world. `/ql ghost` alone lists the builds of your current walkthrough step (or the next three steps) to click. Turn it (`/ql ghost turn`, `turn left`: blocks and their facing, axis, rotation and sides turn with it), move it (`here`, `move x y z`), `hide`, `show` or `remove` it. Once a second the server checks it against the world; when every block is in place (same block, same facing and shape), the ghost is gone and you are told. Ghosts are kept in `world/questline_link/ghosts.json` and come back after a restart.
- **Drawn by the client half.** A player with Questline Link on their own game sees the ghost translucent, the lowest layer still to build stronger, a spot where something else stands in red, and its progress on the HUD; built blocks drop out. A player without it is told once to install it: the ghost still works (it vanishes once built). The server sends it on an optional channel, so players without the mod still join.
- **The remote.** `/ql remote` marks the compass in your hand (nobody is handed an item): right-click a block to move the ghost there, sneak + right-click a storage to link it, right-click the air to hide or show, sneaking to turn it, sneak + left-click to remove it. Vanilla items only, through the server's interact events.
- **The builder storage.** Any chest, barrel or storage block within 16 blocks of the ghost, linked with the remote or `/ql ghost link`: it says what it still needs, and once it holds everything it builds the ghost, bottom layer first, 10 blocks a second, with a sound and particles per block, taking each block out of itself (one door for both halves, two slabs for a double slab, as the website counts). It builds only while you are online, only on air or what a block placed by hand replaces (grass, snow, water), and only where you may build: spawn protection, the world border, adventure mode and any claim mod (through NeoForge's place event; a refused spot is put back, refunded, and not tried again). What it cannot place is left to you.
- **On the website.** `GET /api/minecraft/builds` (server token): the builds with a model, one build's structure with its materials, or the builds near a linked player's step. Each build's page says the `/ql ghost <key>` to type. The button in the tailored walkthrough is 5.16.
- **Assumed, owner to confirm** (the choice card was not answered yet): see-through ghosts drawn by the client half; a marked vanilla compass and any linked storage, not new mod items; air only at 10 blocks a second; picked with commands and the walkthrough.
- **Checks.** Unit tests for turning, placing, the built check, item counts, the payload and the store; four game tests on a real 1.21.1 server (`./gradlew runGameTestServer`, never in the jar): the builder builds from what it holds with the right facing and one door for two halves, leaves dirt but replaces grass, stops when short, and respects a claim. The client drawing has not been seen in a game yet.

## 5.14.0

Task 5.14: Hidden optional quests in the walkthrough (built by Gemini as Claude's sidekick).

- **Classifying invisible optional quests (`walkthrough.ts` in `@questline/minecraft`).** `hiddenQuestKind` and `inWalkthrough` group `hidden === "invisible"` optional quests by their quest-book signals: checkmark-only copyright/authoring notes (`editor`) and untitled empty checkmark placeholders (`leftover`) stay out along with empty chapters, while player-facing secrets and easter eggs (`secret`) are added as `optional: true, secret: true` steps. Secret steps group apart from visible optional steps, stay out of parent `Opens ...` lines and required chapter minutes, carry `secret: true` into AI `walkthrough` and `tailor` inputs, keep 5.10's optional-step placement rules in `tailor.ts`, and render in French through `PackText` (5.13).
- **On the real All the Mons book** (2.2.1, read locally): 70 chapters, 2,036 steps, 4,656 of 4,716 quests — adding the 2 real secrets (`Allthemodium Alloy Trident` and `Jet Boots`) while leaving out the 59 `AllRightsReserved` editor notes, 1 blank `Check this off` dev leftover, and the empty `Intro` chapter.
- **Walkthrough page (`/atmons/walkthrough`, Default and For you).** `WalkthroughView.tsx` and `apps/web/lib/walkthrough.ts` add a `Show secrets` / `Afficher les secrets` filter (off by default; completed secrets still show unless done steps are hidden), mark secret steps `Optional · Secret` / `Optionnel · Secret`, keep incomplete secret titles/tasks/descriptions behind a `Hidden secret · Tap to reveal` / `Secret caché · Appuyer pour révéler` spoiler toggle until done (matching `/atmons`), and exclude hidden secrets from search results and chapter optional counts until revealed by the filter or completed.
- **Assumed, owner to confirm** (the Pane choice card was not answered yet): include secrets and easter eggs only (drop editor copyright notes and blank leftovers), hide them behind a `Show secrets` filter off by default, and use a spoiler toggle until done.
- **Checks.** Unit tests cover hidden-quest classification, grouping, non-spoiler parent `why` lines, Markdown/AI inputs, French `PackText` overlay, `tailorWalkthrough` optional placement, and web secret filters/search. The page was not opened in a browser and the database tests run in CI only.

## 5.13.1

The roadmap's last Phase 5 steps are renumbered, so each task's number matches its release (owner, 2026-12-10):

- **5.13** is the walkthrough in French, released as 5.13.0 (it was 5.15).
- **5.14** is the hidden optional quests (it was 5.16), next, by Gemini as a sidekick.
- **5.15** is the ghost structures in game (it was 5.13).
- **5.16** is the 3D builds in the tailored walkthrough (it was 5.14), which needs the ghosts.

`GEMINI.md` gains how Gemini works here as a sidekick: a worktree and a pull request per task, the owner asked through Pane at each decision, the same checks, and Claude reviews, merges and deploys.

## 5.13.0

Task 5.13: Walkthrough in French (numbered 5.15 until 5.13.1).

- **Hybrid walkthrough localization.** Rules-generated walkthrough prose (chapter intros, task verbs, `why` lines, checkpoints, warnings and tips) renders directly in French from the pack's `PackText` quest, chapter and task translations (`bookFromPack`, `overlayBookTexts`, `buildWalkthrough(..., "fr")`), with zero extra AI quota for repetitive templates. Active walkthrough AI notes (`PackWalkthrough.notes`) are synced into `PackText` under `walkthrough.*` keys (`syncWalkthroughTexts`, `syncPackWalkthroughTexts`) whenever notes are saved or the runner runs `translateTick`, and translated through the existing `translate` job; inline SNBT quest/chapter text missing from `en_us.snbt` is picked up too (`bookFallbackTexts`). Anything not translated yet falls back to English.
- **Walkthrough page (`/atmons/walkthrough`) and For you (5.10).** Both the Default and For you views follow the account's Language setting (`prefs.language`): walkthrough content, goal text, detail/source labels, build kind badges, search/filters, stats and tailored controls all switch to French, replacing the English-only notice with the live `TranslationProgress` panel (now including a "Walkthrough notes" / "Notes du guide" row when AI notes exist). The runner's `tailor` job receives the account's `lang` and localized steps so new tailored notes and added steps match the player's language.
- **In game (Questline Link 5.13.0).** `/ql next`, `/ql done`, `/ql skip`, `/ql where` and background HUD refreshes now send the player's Minecraft client language (`en` or `fr`) to `/api/minecraft/command` (optional on the API, falling back to account settings for older jars). `/ql where` translates quest and chapter titles, and `/ql next` appends a concise localized walkthrough tip (`Tip: ...` / `Astuce : ...`) from `loadWalkthroughTip`.
- **Checks.** Unit tests cover French walkthrough generation, `PackText` AI-note sync and fallback, inline SNBT text extraction, chat tip selection, web French labels and command inputs, and Questline Link `ApiTest` + `LangFilesTest`. The database tests run in CI only; the page and mod jar were not tried in a browser or live game yet.

## 5.12.0

Task 5.12: AI-generated structures.

- **The AI draws the builds that have no 3D model.** While `RUNNER_STRUCTURE=1`, the runner's new `structure` job (Sonnet at medium, no tools, waits when the budget is lean) draws one library build at a time, in walkthrough order: builds with no model first, then the ones that only show their machines in a row. Questline's drawn models and the real builds stay as they are. It is given the build, its parts with the states their blocks take, and the limits.
- **Shapes, not block lists.** The AI writes boxes, hollow shells, frames, lines and single blocks over a short palette, and Questline turns them into the structure format (`docs/structure-format.md`). Short answers, few tokens.
- **Checked against the block list and size limits before you see it.** Every block is one the pack's files have; no creative or admin block (command, structure, barrier, jigsaw, spawners, bedrock, any mod's creative blocks); each property takes a value its blockstate uses; every machine of the build is placed; at most 32 blocks a side and 4,096 blocks. A drawing turned down is asked again with the reason, up to three times a build. The AI may say it does not know how a build looks, and that build is not asked again.
- **Reviewed by you on the build's page.** The model shows in 3D with what it uses, the AI's note on the layout, and Accept this model or Turn it down (with a reason). `/atmons/builds` lists the models waiting, and the menu's Builds count includes them. Accepted, the runner publishes it for every account, labelled as the AI's; your own upload or capture always wins, and `library:import` never replaces it.
- **Settings:** the job shows as "3D models of builds" under AI management.
- Assumed, owner to confirm: which builds (no model, and the 14 in a row), shapes, the pack's blocks at 32 a side and 4,096 blocks, and Sonnet at medium. The job has not run on a real model yet.

## 5.11.6

The 3D viewer draws blocks in their real shapes, and joins the blocks that link together.

- **Shapes.** Each model's elements are kept as they are: their boxes, texture areas, turns and tilts. Before, one box stood in for all of them. A sink, a hopper, an inscriber or a gear now looks as it does in the game, not as a cube.
- **Joins.** A block made of parts (pipes, fences, panes, walls, redstone) shows the parts for the sides it joins. A structure file does not say which sides join, so the viewer works them out from the neighbours. A pipe joins pipes of its own kind and the machines next to it. A fence, pane or wall joins its own kind and solid blocks. Redstone joins the blocks that use it. In the cooking for blockheads infinite water build, the pipe now runs as one line into the sink.
- **Cables without a model.** Some cables are drawn by their mod's code: AE2's cables and parts, and Mekanism's cables. They show as a tube that reaches toward what they join, in their colour or texture. An AE2 bus or terminal shows as a larger box on the cable.
- **Formed multiblocks.** A formed AE2 crafting unit has no model in the files. It shows its plain look instead of a coloured cube.
- **Redstone** is red, and the overlay that hid it is left out.

To see the new shapes, read the looks again (`blocks:import`, see `deploy/README.md`).

## 5.11.5

The iron golem farm had matched a bounty to kill the Trader Villager. It now sits with mining in New Beginning, as 5.11.4 meant it to.

## 5.11.4

Two more classics move to a closer step. The iron golem farm had matched a bounty to kill the Starlight Golem; it now sits with mining in New Beginning. The sugar cane farm had matched a Modular Routers step; it now sits in Food and Farming.

## 5.11.3

The classics now link to better walkthrough steps. Run on the server, the first words matched the wrong quests: "water" found Water Stones, "iron" found Iron Jetpacks, "start" found a Draconic Evolution step. The words are now narrower, and a classic with no close step falls back to New Beginning.

## 5.11.2

The builds library gets 3D models for every build, and classic builds of its own.

- **A model for each of the 87 builds.** For 11 of them it is a real build from an open-source project, credited on the page with its author, licence and a link (`packages/adapters/minecraft/src/library/found/`, `NOTICE.md` and the licences beside them):
  - Mekanism: the fission reactor, fusion reactor, industrial turbine and thermal evaporation plant (a1qs's Mekanism Ponders, LGPL-3.0).
  - AE2: the autocrafting core, certus farm and processor line (AE2's guide, LGPL-3.0); the ExtendedAE assembler matrix (LGPL-3.0).
  - The Create steam engine and crushing wheels (Create Guide, MIT); the Immersive Engineering coke oven (IE Pondering, MIT).
  - The other 62 Questline draws from the build's parts and the multiblocks' known shapes, and the page says so. The last 14 show their machines in a row, joined by their cables and pipes.
  - An owner's upload or capture is never replaced.
- **16 classics**, written straight into the library (owner's choice), each with its model, parts, steps, and the walkthrough step whose title fits it:
  - Drawn by Questline: the simplest cobblestone generator, stone and basalt generators, an infinite water source, sugar cane, melon and wheat farms, an iron golem farm, a dark room mob farm, and a hopper auto-smelter.
  - Real builds: a skyblock starter island (Skyblock Builder, Apache-2.0), a 27k/h cobblestone farm and a dark oak tree farm (DuskScorpio, CC0), and Create iron, tree and crop farms (Create Guide, MIT).
- **Format:** a palette entry may name the item it stands for (an AE2 cable or bus, drawn as the cable bus it sits in, is counted as itself). A structure may carry a `credit`, which an owner's upload drops. The sources are now upload, capture, library and generated.
- **Two commands:**
  - `blocks:import` reads the pack's block looks where the pack is and loads them on the server from one file (17.8 MB for ATMons 2.2.1), so the server needs no mods folder.
  - `library:import` writes the classics and the models.
- **Fix:** blocks with no texture showed white in the viewer, not their plain colour. three.js did not read the colour's form.
- **Checks:**
  - Every model passes the format's checks. Every block id and property is checked against the 33,598 blocks of the ATMons 2.2.1 pack's files.
  - Tests cover the drawing, the found files and their credits, the classics against the library's limits, and step matching.
  - Several models were rendered headless with the pack's textures.

## 5.11.1

The menu groups Minecraft's pages: ATMons, Walkthrough and Builds sit under one Minecraft heading that opens and closes, set in on a line. It opens by itself on those pages (a build's 3D page included) and shows the builds waiting for review while closed. On a phone, the More sheet shows the same group.

## 5.11.0

Task 5.11: 3D structures on the website.

- **A page per build** (`/atmons/builds/<key>`, "See it in 3D" on its card, a 3D tag in the list): the build in 3D. Drag to turn, scroll or pinch to zoom, right-drag to move. Whole build, or **layer by layer** from the bottom up (owner's choice): each layer's new blocks counted by name, the layers below dimmed, the ones above hidden. Beside it, what to gather (every block counted as the item that places it: both halves of a door once, a double slab twice, a wall torch as a torch) and the build's written steps.
- **Real textures** (owner's choice). The quest book import reads each block's look from the pack's files: the blockstate variant for each state, its model's texture on each face, from the mods' jars, the pack's KubeJS assets and, for vanilla's own, a client jar or resource pack given with `--assets` (a server has none; without it vanilla blocks are plain colours). Served to signed-in accounts only. Each block is one box (stairs look like full blocks, fences like posts) or crossed planes for plants; grass, leaves and water take a plains tint; animated textures show their first frame.
- **Two ways to add a model** (owner's choice: both, owner only): upload a structure block's `.nbt` file on the build's page, or capture it in game with Questline Link 5.11.0: `/ql capture pos1`, `/ql capture pos2`, then `/ql capture <build key>` (operators; the game's own API reads the blocks; the owner's server only). The runner checks it again at its next look (no AI) and publishes it for every account; a newer one replaces it, and models follow their build to the next pack version.
- **One structure format** for the site, the runner and the mod (`docs/structure-format.md`): up to 64 blocks a side and 32,768 blocks, air dropped, each state once, shrunk to the blocks, bottom layer first.
- Migration `0023_structures`: `PackBlock`, `PackTexture` and `PackStructure` (shared game data, read-only for the app) and `StructureUpload` (yours, row-level security; in your export without its blocks, and deleted with your account).
- Questline Link 5.11.0: `/ql capture`, in English and French.
- Tests: the NBT reader, the format's checks, materials, block looks from model files (unit); the viewer's faces, turns, hidden faces and layers, structure files and the capture input (web); the capture body and messages (mod); the runner's publish step and the carry to a new pack version (Postgres, in CI). The block reader ran on a real client jar and a 115-mod instance (6,455 blocks, 4.3 MB of textures), and the viewer's drawing was checked headless with real textures. The page and `/ql capture` have not been tried on the server or in game.

## 5.10.1

Two runner tests that failed now and then in CI (and on `main` after 5.9.0) are fixed; nothing else changes.

- The agy test waited a fixed 30 ms for the MCP run to start after agy's files were rewritten; it now waits until the run has started (at most 2 s).
- The translation lanes test took the first Claude call to be lane `claude-1`, but both Claude lanes start side by side; it now looks for `claude-1`'s input among the calls.

## 5.10.0

Task 5.10: the tailored walkthrough, the AI's route for you.

- **For you** (owner's choice: a switch on `/atmons/walkthrough`, opening first; Default is the walkthrough as written). Your steps in the order of your route (your goal and pace, 5.4), without what you have done, set aside or what lies outside your goal. A chapter the route comes back to later shows again as a new run of steps. Optional steps sit beside the step before them, after what they need. Search, filters and check-off work as before.
- **What to bring, checked.** Each item says how many your linked player holds (Questline Link's inventory with the ender chest, 5.9): "you have 9, 7 to go", or a tick when you have enough. Tags and FTB filters are resolved through the server's recipe export; what cannot be told says nothing. A step whose items you all hold says so.
- **The AI's changes** (owner's choices). While `RUNNER_TAILOR=1`, the runner's new `tailor` job (Sonnet at medium, no tools, waits when the budget is lean) runs when your game moved: 5 quests done, a new chapter or dimension, or what you hold of what the next steps ask for. It runs at most once every 2 hours. It reads your next 15 steps, what you hold and who you are in game, and may skip, move, add or note steps. A validator keeps only changes to steps it was shown, moves that put no quest before what it needs, added steps with a new key, plain text and only the pack's items, and at most 12 a run. What passes applies at once as an applied proposal at L2, marked as the AI's, with Undo on each change and Done on each step it added. A skip hides the step in For you only: its quests stay on your route, in `/ql next` and in the quest book; skipped steps are listed apart with Show again.
- The quests and progress the pathfinder reads now live in `@questline/minecraft/tailor-store`, shared by the website and the runner.
- Tests: the order, optional steps, have counts, tags and filters, the AI's changes and their limits, the validator, when to ask again and the AI's input (unit); undo and done (web); the runner's queue and apply step (Postgres, in CI). The job has not run on a real model, and For you has not been opened in a browser here.

## 5.9.0

Task 5.9: Questline Link reports your situation, in depth. Also: 5.13 on the roadmap now has a builder storage block (owner, 2026-12-10).

- **What the mod sends about a linked player** (owner's choice: all four): their inventory with armour, offhand and ender chest (item and count), the dimension and chunk they are in (never the exact position), Cobblemon's Pokédex (species seen and caught, read through Cobblemon's own API, and left out when Cobblemon is missing) and the recipes in their recipe book. It goes to `POST /api/minecraft/situation`, gzip, and lands on the account the player linked on that server (`MinecraftSituation`, migration 0022, row-level security). Unlinked players send nothing.
- **When** (owner's choice): at login, every 5 minutes when something changed (only the kinds that changed are sent), at once on a dimension change, and on `/ql sync`.
- **Who decides** (owner's choice: both): the server, with `shareInventory`, `shareDimension`, `sharePokedex` and `shareRecipes` in its config, and each player, with `/ql share` (shows each kind) and `/ql share <kind> on|off`, kept in the world folder. A kind turned off is cleared on Questline, not kept.
- **In game, on `/atmons`.** Each linked player's place, what they carry (most first, by the pack's item names), Pokédex counts, recipe book size, and advancements per mod as the tech milestones.
- **The recipe graph** (owner's choice: operator command and on pack change). `/ql export`, for operators, and an export 30 seconds after start whenever the recipes changed since the last one, send every recipe and item tag as the server loads them, after the pack's KubeJS scripts, in gzip parts small enough for the proxy. Only the owner's servers may send them. The runner joins a complete export and writes it as the pack's shared recipe graph (`PackRecipe`, `PackTag`), gives each item the recipe the server really loads (a crafting-table recipe first, then the item's own mod, then the fewest inputs, with tags shown by name), drops the recipes the scripts removed, and works the builds' costs out again; the builds page then says "as the server loads it".
- **Gzip bodies.** Every API route now takes a gzip request body (`Content-Encoding: gzip`), unpacked to at most 64 MB.
- Your data export and account deletion include the situation and the export records.
- **Roadmap: 5.13.** Besides placing ghosts, the remote links a builder storage block to a ghost: once the storage holds every block the ghost needs, it builds it, block by block, fast and animated, using up what it holds, and only where the player may build.
- Tests: the mod's bodies, change detection, share file, input merging, parts and gzip (Java); the situation and export inputs, gzip reading, recipe choice and tags (TypeScript); the routes' storage and the runner's apply step (Postgres, in CI). Not yet run on the real server.

## 5.8.0

Task 5.8: the builds and automation library.

- **Builds drafted by the AI, reviewed by you** (owner's choice). While `RUNNER_BUILDS=1`, the runner's new `builds` job (Sonnet at medium, no tools, waits when the budget is lean) drafts up to four builds for one walkthrough chapter at a time: a farm, processing line, auto-crafting, storage, power or other build, with what to place, what else to gather, two to twelve build steps, and the walkthrough step where it pays off. An empty answer is fine for chapters with nothing to build.
- **Checked before you see them.** `checkBuilds` keeps a draft only when it names a real step of the chapter, uses only item ids the pack has (with at least one the chapter's quests name), and has plain short text with no links or markup and a free key. A draft that breaks a rule is turned down whole, and you can see why.
- **Your answer on `/atmons/builds`.** The drafts that passed wait there as a proposal per chapter (on your account, apart from the task proposals on Quests); tick the ones worth keeping and accept, or turn all down. The menu's Builds entry counts what waits. The runner then writes the accepted builds to the shared library (`PackBuild`); the web app only reads it.
- **The pack's own items and recipes.** `quests:import` now also reads every mod jar in the pack's `mods/` folder and the pack's `kubejs/` data: item models, English names and one recipe per item (`PackItem`, migration 0021). Items the pack's KubeJS scripts name are marked, since their recipe may differ in game. On the owner's server files: 52,664 items, 20,894 with a recipe, 1,072 marked. `--no-items` skips it. A small zip reader (`jar.ts`) reads only each jar's directory and the files needed.
- **What the machines cost.** Each build in the library lists its machines and materials by name, and what the machines cost one recipe down, added up from the pack's recipe files, saying which machines have no recipe or a recipe the scripts may change. The exact recipes come with the mod's export (5.9).
- **On the walkthrough.** A step with builds says so and lists them under "Builds for this step", linking to the library; a build's "Pays off at" opens the walkthrough at its step (`?step=`).
- **Pack updates.** A new pack version keeps the builds whose step is still in its walkthrough, with costs worked out again.
- Tests: the jar reader, recipes, names and the index on a made-up pack; the checker, costs and helpers; the runner from a queued chapter to the library (Postgres, in CI). The job has not run on a real model yet.

## 5.7.0

Task 5.7: the interactive walkthrough page.

- **`/atmons/walkthrough`.** The default walkthrough of 5.6 as a page: chapters and steps that open and close, each step with what to do, why, what to bring and its details (tips, warnings and checkpoints, each with its own icon, label and source: quest book, rules or AI note). Built for a phone first: 44 px tap targets, one column, steps loaded only when a chapter is open.
- **Search and filters.** One search box over chapter, step and detail text (every word must match, any case, accents ignored); a search opens the chapters it found things in. Filters: hide done steps, show optional steps.
- **Progress follows your quests.** A step is done when all its quests are. Progress per chapter and overall counts the steps that are not optional; optional ones are counted apart. It refreshes live, like `/atmons`.
- **Check off a step.** The square marks the step's open quests done through the same `/api/atmons` route a tap on a quest uses. A done step cannot be unchecked here, so nothing is ever undone by this page.
- **Quest links.** Each quest of a step links to it in the quest book (`/atmons?chapter=...#q-...`).
- **Menu and links.** A "Walkthrough" entry follows ATMons in the menu (it leaves with the game when you hide All the Mons) and a button on `/atmons`. With no walkthrough loaded the page says so and points to the quest book.
- Pure helpers (`apps/web/lib/walkthrough.ts`) are unit tested. The text is English: the walkthrough itself is English only for now.

## 5.6.2

A change to task 5.5 (translations), made after 5.6.1, so a patch of the newest version. The plan does not change.

- **Translation lanes.** With `RUNNER_TRANSLATE_LANES=gemini:2,claude:2` (owner's choice: both providers, at most two lanes each and four in all), the runner translates the quest book in several batches side by side instead of one, to get through the ~8,800 French texts faster. Unset, nothing changes: one batch at a time, Gemini first.
- **Each lane keeps to its provider.** A Gemini lane runs only on Gemini and a Claude lane only on Claude (the job's route: Haiku at low, or the model set on `/settings`), whatever `RUNNER_PREFER` says. When Gemini is set aside (sign-in, quota, error), its lanes wait for it and the Claude lanes go on; when a Claude lane hits a plan limit, the Claude lanes wait for the reset and the Gemini lanes go on. A failed run holds back its own provider's lanes for 30 minutes, as before.
- **No text in two batches.** A new batch leaves out every text that a queued or running batch holds; finished batches are saved first, through the same checks, and saving stays safe to repeat.
- **The governor still decides.** Claude lanes wait in lean or paused mode, above the 5-hour ceiling and once Questline's scheduled share of the week is used; Claude runs still going on count at their measured cost, so two lanes cannot pass the share together. Gemini lanes follow Gemini-first's rules, as translations did.
- **Runner and executor.** Lane runs go on in the background, one per lane, beside at most one other job, which still runs as before. The AI executor takes up to five runs at once (it refused a second one), each with its own request and abort, still as the `questline-ai` user. Gemini runs that need the same `agy` setup (no tools, as translations) share it: the first sets it up, the last undoes it, and the gate that keeps `agy` off the shell and files stays while either runs; any other Gemini run waits for them. Status writes no longer overlap. On a stop, the runner lets lane runs finish.
- Log lines name the lane (`translate [gemini-1]`). Documented in `deploy/README.md` ("Minecraft quest book") and `questline.env.example`; `set-env.sh` checks the value.

## 5.6.1

A fix to task 5.5 (translations), made after 5.6.0, so a patch of the newest version.

- **Translations are saved with the owner connection.** The runner read and wrote `PackText` with the app-role connection (`APP_DATABASE_URL`), and the app role cannot write that table, so saving translations on the VPS would have failed with a permission error. `translateTick` now saves with `DATABASE_URL`, as the walkthrough notes of 5.6 do; reads stay on the app role.
- **Plan and roadmap.** New steps 5.15 (the walkthrough in French) and 5.16 (hidden optional quests), from the owner's answer on 5.6's assumptions.

## 5.6.0

The default walkthrough, task 5.6: the whole quest book as one written route, start to end, the same for every player. The page that shows it is 5.7.

- **The route** (`walkthrough.ts` in `@questline/minecraft`, pure and tested): chapters in the game's order, moved only where a chapter needs a quest of a later one (where chapters need each other both ways, the game's order stays and a warning says so). In each chapter, the quests in dependency order, grouped into steps: the quests the same quests open, at the same depth, up to six to a step. A quest both invisible and optional (editor notes, secrets) is left out, and so is a chapter left empty.
- **Each step** links its quest ids and says what to do (a line per task), why (what it opens, which chapter it leads into, its rewards), what to bring (the items its tasks ask for) and about how long by the pathfinder's guide. Its details are tips, warnings and checkpoints, each marked by source: the pack's own quest text (`book`); rules over the book (`rules`: "any one of A or B opens it", hidden quests, repeatable quests, a reward you choose, tasks in order, a hand-in of 1,000 or more worth automating, a dependency in a later chapter); a checkpoint where a step opens another chapter and at the end of each chapter.
- **On the real All the Mons book** (2.2.1, read locally, not in the repo): 70 chapters, 2,034 steps, 4,654 of 4,716 quests (62 hidden editor quests left out), about 219 hours by the guide; 3,321 tips from the pack's text, 125 from the rules, 82 checkpoints.
- **Storage**: a `PackWalkthrough` table (migration `0020_pack_walkthrough`; the deploy applies it), a row per chapter of a pack. Shared game data like the pack's quests: the app role may read it, not write it (the migration says so too). `quests:import` writes it with the pack. `quests:walkthrough --dir <pack> --md out.md` writes it to a file to read through, without the database.
- **The AI's notes**: the runner's `walkthrough` job, while `RUNNER_WALKTHROUGH=1` is set, a few steps of a chapter per run, no tools, Sonnet at medium (research class, waits when the budget is lean). A validator keeps only details of a known kind in plain text (8 to 400 characters, at most 3 lines, no links, colour codes or markup), at most 4 per step, a "why" line and a chapter intro within limits, and items to bring only from the items that chapter's quests name. Notes are kept per step with its fingerprint, so a step changed by a pack update drops its note and gets a new one; unchanged steps carry their notes to the new version. A chapter whose notes are all turned down three times stays as the rules wrote it. The runner writes the notes with `DATABASE_URL`, since the app role cannot.
- **Format for 5.7**: `loadWalkthrough(db, packId)` gives `{ format, packVersion, chapters: [{ id, title, intro, needs, minutes, details, steps: [{ id, title, quests, optional, do, why, bring, minutes, details }] }], counts, sources }`.
- Decisions confirmed by the owner on 2026-12-10 (English only and the left-out invisible optional quests hold for now: 5.15 and 5.16 on the roadmap): the chapter order is the game's, so in All the Mons The ATM Star, the end goal, comes 7th of 70 (its quests only wait on its own chapter; a play order needs the owner or the recipes); steps group up to six sibling quests; the walkthrough is in English for now (French through the translate job later); invisible optional quests are left out; the AI job's name (`walkthrough`), its model (Sonnet, medium) and its switch (`RUNNER_WALKTHROUGH`, off by default).
- Not in this task: recipes and material trees (no source yet: the mod's `/ql export` is not built), the wiki (no source picked; nothing is taken from memory), the page (5.7). The AI job has not run on a real model yet.

## 5.5.1

A progress bar for the quest translation (a patch of 5.5).

- **On `/atmons`**, above Your route: Français, texts done of all and the percentage, a bar that moves by itself every five seconds while the tab is open, the pace (texts a minute) and the time left at that pace. Tap it to see titles, subtitles and descriptions on their own bars, and how many texts stay in English because the AI broke the formatting. It stops asking once the work is done.
- `GET /api/atmons/translation?lang=fr` gives the same numbers.

## 5.5.0

Quest translations, task 5.5: the quest book in French. English stays the default.

- **Where the French comes from** (owner's choice): the pack's own French where it has some, and the AI for everything else, every description included. On the real All the Mons book that is 273 of 9,095 texts from the pack; about 8,800 are left for the AI.
- **Storage**: a `PackText` table (migration `0019_pack_text`; the deploy applies it), one row per pack, language and the pack's own language key. It is shared game data like the pack's quests, so the app role can read it and not write it. `quests:import` now loads the English texts and the pack's French, and carries the AI's work over to a new pack version where the English did not change.
- **The AI job**: `translate`, queued by the runner itself while `RUNNER_TRANSLATE=fr` is set. It sends about 30 texts per run, no tools, Gemini first like the other jobs, and waits when the budget is lean. What comes back is kept only if the colour codes, `{...}` references, `%s` and `\n` are the same and the line count matches; otherwise the text stays in English after three tries. A failed run pauses the next one for 30 minutes.
- **Website and game**: a Language setting (English or Français) on `/settings`, kept on the account. `/atmons`, Your route and the answers of `/ql next`, `done` and `skip` show chapter, quest, subtitle, description and task names in that language, English where a text has no translation yet.
- Not in this task: the mod sending the player's game language (the account's setting decides for now), and the Questline pages themselves, which stay in English.
- To start it on the VPS: set `RUNNER_TRANSLATE=fr` in the runner's environment, run `quests:import` once to load the texts, restart the runner. Progress shows in the runs list.

## 5.4.0

The pathfinder, task 5.4: where to go next in the quest book.

- **Route** (`route.ts` in `@questline/minecraft`, pure and tested): from a goal, the whole book or one chapter, and what you have done, it orders the remaining quests so none comes before what it waits on. A quest is worth itself plus the quests it opens; it costs the default minutes of its tasks times your own pace in that chapter (the median gap between your completions, once five are known; breaks over 90 minutes and batches under 30 seconds left out). The best value per minute goes first, with a nudge to stay in the chapter. A quest set aside counts as met for what waits on it; where the book lets you choose (one of, or a minimum of, its dependencies) it takes the cheapest way.
- **Your route** on `/atmons`: pick the whole book or a chapter, see the next six quests with their time and what they open, mark one Done or Set aside. The goal is kept on your account (migration `0018_atmons_goal`; the deploy applies it) and shows live.
- **In game**, `/ql next`, `done` and `skip` now follow the route: the next quest is its first step, no longer the first open quest in book order.
- Not in this task: recipes and materials, tips, and the AI's refinement of the route. They come with the tailored walkthrough (5.9, 5.10), which needs the mod's recipe export.
- **Plan change (owner, 2026-12-10).** 5.5 is now French only, English stays the default. Nine new steps finish Phase 5 as a complete walkthrough: 5.6 default walkthrough, 5.7 interactive page, 5.8 builds and automation library, 5.9 the mod's deep view of your situation, 5.10 the AI's tailored walkthrough, 5.11 3D structures on the website, 5.12 AI-generated structures, 5.13 ghost structures in game, 5.14 3D builds in the tailored walkthrough. Phase 5 now runs to week 15 and the phases after it move by three weeks.

## 5.3.1

Design change to 5.3 (owner's choice): the mod's config is a NeoForge SERVER config, `<world>/serverconfig/questline_link-server.toml`, instead of a COMMON one in `config/`. NeoForge may sync server configs to players who join, and the file holds the server token: `deploy/README.md` now says to keep the server to people you trust and to make a new token if it was ever shared. The week % for 5.3 is logged: 18 to 20.

## 5.3.0

Questline Link, the Minecraft mod (`mods/questline-link`, NeoForge 1.21.1, Java 21). Server side first, so it works alone: players without the client mod get every command and answer in chat.

- **Quests and advancements**: on the server, FTB Quests' quest-completed event (server side only, keyed by quest id and team) and NeoForge's advancement event are sent to Questline with the Minecraft server token, every 5 seconds, kept and sent again when Questline is away. On each login the player's team's whole book is sent once, which fills any gap. Quests are marked on the accounts the team's players linked, and on no other; advancements are kept once per player as `mc.advancement` events. Only NeoForge's and FTB Quests' events and APIs: nothing reads the game's memory or is injected.
- **Linking**: `/settings` > Minecraft players makes a one-time code (10 minutes); `/ql link <code>` in game links that player on that server to your account. Unlink there too. New tables `LinkCode` and `MinecraftLink` with row-level security: a server sees only the links made on it, and can make one only for the account whose code is redeemed (migration `0017_minecraft_link`).
- **`/ql`**: `next` (the first open required quest in the book's order, until the 5.4 pathfinder), `done` and `skip` (on the quest last shown; a quest set aside is the new `skipped` state, never one already done), `ask <question>` (queues the runner's new `ask` job: it reads your progress and changes nothing, and its answer comes back in chat), `where [item]` (quests that ask for the item or give it; the item in hand without a name). `/ql` alone lists them.
- **HUD**: a client with the mod shows the next quest, its chapter, the quest's progress in FTB Quests and the book's, top left, shown or hidden with H (Controls > Questline Link). It is sent on an optional channel, so clients without the mod still join.
- **Two languages**: every message, HUD line, key name and category is a translatable text in `en_us.json` and `fr_fr.json`; the server also sends its own text in the player's game language, for players without the mod. A JUnit test checks both files have the same keys and arguments, and that every key the code uses exists. The new `/settings` section is in English and French too (`apps/web/lib/i18n.ts`, picked from the browser's language; a test checks the keys match).
- **API**: `POST /api/minecraft/link`, `/api/minecraft/command`, `/api/minecraft/events`, `GET /api/minecraft/ask`, all for a Minecraft server token only; `POST /api/minecraft/progress` also takes `players` (the save watcher's posts are unchanged).
- **Checks**: the jar builds with Gradle (Java 21 fetched by Gradle) and its 15 unit tests pass; CI gets a `mod` job in `ci/ci.yml.template` (copy it to `.github/workflows/ci.yml`). The mod has not been run in game yet. How to install: `deploy/README.md`, "Questline Link mod".
- **Not in this task**: Cobblemon events, `/ql export` (recipes and tags), Xaero's Minimap and JourneyMap waypoints, the Walkthrough screen. Quest names stay as the pack gives them until 5.5, quest translations, a new planned step.

## 5.2.0

The save watcher: quests you finish in Minecraft are marked on `/atmons` without a tap.

- **`quests:watch`** (`@questline/minecraft`) reads a team's file in `world/ftbquests/` (its `completed` list), and posts the quests when that list changes: `--list` shows the teams, `--team` picks one (by id, or a name that fits only one), `--once` for a try. The token is read from the environment, never the command line. Files only: nothing reads the running game.
- **`POST /api/minecraft/progress`** takes a Minecraft server or desktop token and a list of ids, marks the quests of the pack shown done on that token's account (source "watcher") and answers how many were new, already done, or not quests of the pack. It never undoes a quest, so a hand mark ahead of the game stays. Other accounts are untouched.
- **Tokens**: `/settings` > Devices and tokens can now make a Minecraft server token next to the desktop agent's.
- `deploy/README.md` has "Minecraft save watcher", and `deploy/systemd/questline-quest-watcher.service` is a template. Neither `deploy.sh` nor this release installs or starts anything on the server. Not changed: advancements and the Pokédex (the Link mod, 5.3).

## 5.1.1

The week % after task 5.1 is logged in `PROGRESS.md`: 16, read by the owner on 2026-12-10 (the week % before was not read). No change to the site.

## 5.1.0

The All the Mons quest book, read from the pack's own files (Phase 5, Minecraft).

- **`packages/adapters/minecraft`**: an SNBT reader (quoted and unquoted keys, lists with or without commas, typed arrays such as `[I; 1, 2]`, number suffixes such as `1b`, `3L`, `1.5f`, `2.0d`, longs kept exact) and the FTB Quests book on top of it: chapter groups and their order, chapters, quests with their position, optional and hidden flags, tasks by type with their target and count (item, checkmark, kill, dimension, advancement, structure, biome, observation, stat, location, energy, fluid, XP, custom), dependencies (all, one of, a minimum, or a single task of another quest) and rewards (items, XP, levels, reward tables). Names and descriptions come from `lang/en_us.snbt`, with colour codes and pictures left out; a quest with no name takes its first task's, as in game. Anything it does not know is counted in a report, never dropped silently.
- **Import**: `pnpm --filter @questline/minecraft quests:import --dir <pack folder>` writes the book as knowledge pack `atmons-quests@<pack version>` (the version from `config/bcc-common.toml`, or `--pack-version`), one node per quest and an edge per dependency; `--dry-run` only reports. Running it again changes nothing that did not change. A newer version is added beside the old one: it is diffed by quest id (added, removed, changed, kept), every account's marks move over by quest id, TODO tasks follow their quest, and a task whose quest is gone gets a comment and keeps its old link. How to run it on the server: `deploy/README.md`, "Minecraft quest book". The book is not in the repo; only a small hand-trimmed copy for the tests is.
- **`/atmons`**: the chapters by group with your progress (optional quests apart), then a chapter's quests, each after the ones it waits on, with their tasks, what they wait on (across chapters too), rewards and text. Tap the square to mark a quest done, live on every open screen. Quests hidden in game stay hidden until tapped. In the menu (ATMons), on Home, as a start page and in Settings > games shown.
- The owner's book reads in full: 71 chapters in 11 groups, 4,716 quests (650 optional, 187 hidden), 5,775 tasks, 7,146 rewards, 5,179 dependencies (9 on a task), with no unknown type or field and no dependency left unresolved.

## 4.5.3

The plan changes on the owner's call (2026-12-09): Minecraft comes before CS2. Minecraft is now P5 (weeks 10 to 12, steps 5.1 to 5.4: quest-book import, save watcher, Questline Link mod, ATMons pathfinder) and CS2 is P6 (weeks 13 to 14, steps 6.1 to 6.4). The roadmap, `docs/PLAN.md` (build order and phase table), the README block and the Coach preview note follow; a Phase 5 table with proposed models and efforts is in `PROGRESS.md`. Nothing was built for either phase yet, so no step or release is renumbered.

## 4.5.2

The progress page, on the owner's call.

- Each step shows the model and effort it runs with, in gray italics after its title (for example "Opus 5.5, high"). They come from the task table into `docs/roadmap.json` (`model` and `effort` on a step); steps of later phases have none until they are scheduled.
- The phase buttons take their status's colour, with an icon in the same colour: green with a check when done, amber with a play mark when under way, gray with a pause mark on standby and with a clock when planned.
- The page opens on the phase under way (the next one between phases) instead of the overview; the Overview button still lists every phase.
- The effort cell of rows 3.5 to 3.7 was missing from the task table in `PROGRESS.md`; it is back (medium).

## 4.5.1

The week % after task 4.5 is logged in `PROGRESS.md`: 13, read by the owner on 2026-12-09 (the week % before was not read). No change to the site.

## 4.5.0

General configuration at the bottom of `/settings`: devices and tokens, your data.

- **Devices and tokens**: the devices that can post to your account, with their kind and when they were last seen. Make a desktop-agent token (named for its PC; shown once, only its hash is kept) and revoke any device: its token stops working at once, and what it already posted stays, no longer tied to it.
- **Export**: everything the account holds as one JSON file. Left out as secrets: token hashes, the stored AI key, push subscription keys and the addresses of subscribed calendars.
- **Delete**: removes the account and everything in it in one transaction (all or nothing), after you type your display name exactly, then signs you out. Migration 0016 adds the two row-level security policies the app needed to delete an account and the shares where it is the friend. Signing in with Steam again makes a new, empty account.
- Notifications were built in 3.5 and stay where they are. The "Preview" banner is gone from `/settings`: nothing on it is example data any more.

## 4.4.0

AI subscriptions on `/settings`: the plans your AI runs on, their limits and when they renew.

- **Kept on the account** in an `aiPlans` column (migration 0015), per provider: the plan's name, a renewal date, how often it renews (once, monthly or yearly) and a note on its limits. Typed in by you: Questline reads no billing from Claude or Google and takes no payment.
- **Renewals** show as a date and the days left. With a cycle, a date that has passed rolls forward to the next one (31 January stays the end of the month after a short February). Within 7 days, or once passed with no cycle, the row is flagged.
- `@questline/ai` holds the rules: `readAiPlans`, `changeAiPlans` (a bad date, an over-long note or an unknown provider is refused with a reason) and `nextRenewal`. `PUT /api/ai/plans` takes a partial change. Not changed: the budget and limits of 4.3 still come from the plan's table, not from what you note here.

## 4.3.1

A test fix inside task 4.3: the runner's store test for 4.2's settings expected the old shape and failed in CI once 4.3 added the limits and ask-first list to it. It now checks the 4.2 fields it is about. No change to the site.

## 4.3.0

AI usage on `/settings`: how much of your week Questline's AI may take, when it slows down, and what waits for your OK.

- **This week**: the share of your week used and passed, the governor's mode under your limits, and what Questline's runs spent of each budget share since the reset.
- **Budget and limits**, kept in the account's `ai` column next to 4.2's choices: the scheduled share (the plan's 15%) and the on-demand share (5%), lean and paused by pace (5 and 15 points ahead), paused at a share of the week (85%), and the 5-hour ceiling (80%). Each can be made stricter than the plan's value, never looser, so the AI never takes more than the plan gives it; a share set to 0% keeps Claude off that kind of job. One button puts them all back. The runner, the AI chip and `runner.sh status` all use the same limits.
- **Approvals**: the ask threshold (a job measured above 3% of the week asks first, or less if you set it), and "ask first" for each job the runner can run. Opus jobs still ask until they are measured, and the master walkthrough always asks.
- **Waiting for your OK**: each run that asks is listed with the route it would take. Approve it; run it on the cheaper route (the job's lean route, for example Sonnet 5.5 at medium for the nightly goals, kept on the run in a new `lighter` column, migration 0014); run it after the weekly reset; or cancel it. `POST /api/ai/approvals/:id` answers one run of your own account. The AI chip and the live rail link there when a run waits.
- `@questline/ai` holds the rules: `UsageLimits`, `USAGE_BOUNDS`, `routeFor`, `lighterRoute` and `spentShares` (now shared by the runner and the page). Not changed: no push notice when a run starts waiting, and subscriptions with their limits and renewal dates are 4.4.

## 4.2.0

AI management on `/settings`: which AI runs, whether it is signed in, and how each job runs.

- **Kept on the account** like 4.1's preferences: an `ai` column for your choices and an `aiStatus` column the runner writes (migration 0013), both read through `@questline/ai` (missing or bad fields fall back to the defaults). `GET` and `PUT /api/ai/settings` take only what they change; a job set to `null` goes back to the plan's table.
- **Providers**: Claude and Gemini each on or off. A provider turned off is never used: with Claude off its jobs go to Gemini (still asking first where the job asks, and heavy jobs still at night), with Gemini off the runner uses Claude's table, and with both off every job is skipped and the planner packs the day without AI goals.
- **Sign-in status**, from what the runner last saw, with no extra AI run: signed in after a run that worked, signed out after a run that failed on its sign-in (Claude Code's "Not logged in · Please run /login" and the like are now told apart from limits and other failures), not set up when the executor finds no `agy`, and unknown before any run. The page also says whether the runner is running (it writes every few minutes), whether the AI executor answers, which AI goes first, and until when Gemini is set aside after a failure. Only the shortened error is kept, never a token.
- **Jobs**: model (Haiku, Sonnet or Opus 5.5; never Fable) and effort (low to xhigh; never max), or off, for each job the runner can run today: the connection test and the nightly goals. The others appear as their tasks build them. A choice changes the normal route; lean and paused modes keep the plan's table but never run heavier than your choice. Opus jobs still ask first until they are measured. A job turned off is skipped with the note "turned off in settings". The ledger's planned route shows your choice.
- `runner.sh status` prints the settings. Not changed: the provider order still comes from `RUNNER_PREFER` on the server (Gemini first unless it says `claude`); budgets, limits and approvals are 4.3.

## 4.1.0

The settings page: how the site looks and where it opens, kept on your account.

- **Kept on the account** (owner's choice), so your phone and PC agree: a `prefs` column on the account (migration 0012), read through `@questline/planner/prefs` (missing or bad fields fall back to the defaults, field by field). `GET` and `PUT /api/prefs` take only the fields they change. The theme is still cached in the browser so the first paint has no flash; the account's choice wins once the page loads, and the rail's toggle saves it too.
- **Start page**: `/start` sends you to the page you chose. Signing in lands there, and so does the home-screen icon (`start_url` in the web manifest; an app added before 4.1.0 keeps its old address until you add it again). A game you hide cannot be the start page.
- **Games shown**: COD MW4 and GTA 6 can be turned off. They leave the menu, the module tabs and the objectives on Home; their pages still open by address.
- **Time zone**: set on `/settings` with the browser's zone one tap away (the planner reads the same field as before).
- **Clock and dates** (owner's choices: 24-hour or 12-hour, and day, month or year first): the times in the planner's days and blocks, the Now card, check-ins, quest comments and history, proposals, readings and the test-quest notice follow it. Not changed: the painted grids' hour labels and the AI budget tooltip. Week start is not an option: the planner's week starts on Monday.
- No other change to the planner; the page's other Preview rows (providers, jobs, budgets, devices, data) are tasks 4.2 to 4.5.

## 3.7.0

The Now card: what you are doing, on any device.

- **The card** (owner's choice: top of Home, and a `/now` page for a phone's home screen; not in the nav): the block under way with its task, goal, success criterion and the time left, then the next task block. Between blocks it shows the next one; with nothing planned it points to the planner. It shows how many blocks wait for a check-in, refreshes when the plan changes, at the moment a block ends or begins, and when the page comes back to the front.
- **Actions** (owner's choice): **Start** marks the block under way (up to 15 minutes early). **+15 min** gives the block more time and plans the rest again from now; it stops at work or at a block you already started (calendar events are not checked). **Finish** opens the 3.6 check-in on the card, on Partly with the minutes so far when the block is not over.
- The start and heads-up notices (toast, Web Push, ntfy) now open `/now`; the end notice still opens the check-in on `/planner`.
- `GET /api/planner/now`, `POST /api/planner/blocks/:id/start` and `/extend`; `@questline/planner/now` holds the rules. No schema change.
- Phase 3 is built. Its gate (a full week planned around your work and events, check-ins re-pack the day) waits for the owner's word.

## 3.6.1

A fix in the area of notifications (3.5): the runner did not start on the VPS.

- `web-push` is a CommonJS module, and the runner (run by Node's ESM loader) failed on `import webpush from "web-push"` with "does not provide an export named 'default'". The runner restarted in a loop from the 3.5.0 deploy until this fix, so the nightly re-plan and the notices did not run in that time. The import now works either way the loader exposes the module, and a test imports the sending code the way the runner does. Typecheck and the other tests could not see this, since none of them load that file under Node.

## 3.6.0

Check-ins: after a block ends, you say how it went, and the rest of the plan follows.

- **A notice at the end of each task block** (owner's choice), on the same channels as 3.5 (toast with a Check in link, Web Push, ntfy). It carries the block's check-in question, is sent once, and is sent for an hour after the block ends.
- **A Check in card on `/planner`** for blocks that ended in the last six hours: **Done**, **Partly** (the minutes you did, 5 to under the block's length) or **Skipped**, with a note up to 300 characters. The minutes start from a recorded play session on the same game when there is one (owner's choice), else the block's length.
- **The answer settles the block and the plan moves.** Done keeps the block; Partly shortens it to the minutes done, so the packer counts exactly that and the freed time goes back to the pool; Skipped counts nothing. Then the packer plans again from now (owner's choice): done, started and answered blocks never move, and blocks that did not change keep their ids. A task is never completed by a check-in alone. A block with no answer still counts for nothing, as before.
- `POST /api/planner/blocks/:id/checkin` and `GET /api/planner/checkins`; `@questline/planner/checkin` holds the rules. Block gains `checkedAt`, `doneMin` and `checkNote` (migration `0011_checkins`).
- The re-plan after an answer covers the same seven days as the Plan button, not only today; it gives the same plan for days that did not change.
- Not yet run on the VPS.

## 3.5.0

Notifications: each task block announces itself, with its goal.

- **A heads-up and a start** (owner's choice: both, with a setting): the runner sends a heads-up 0, 5, 10 or 15 minutes before a block (default 5; 0 is start only) and a notice at its start that gives the goal. Each notice is sent once: its record, one per block and kind, is written before anything is sent. A notice is only sent while its block is not over, so a runner that was down all evening does not flood you. Work and breaks are not announced.
- **Three channels** (owner's choice: all three): toasts on any open page (every 20 s while the page is visible, seen once across tabs), Web Push to the devices you subscribe on `/settings` (works with the tab closed; a dead subscription is dropped), and ntfy through a server and topic of your choice. One channel failing does not stop the others.
- **Settings > Notifications** replaces the placeholder: heads-up, the three channels, Use this device / Stop here, and a **Test** button: Add test quests puts three random quests with goals on today's plan, starting just after the heads-up would fire, built from templates for your games (no model is called; marked as test data, `project: notification-test`). Remove them clears the quests, blocks and notices.
- **Setup**: Web Push needs a VAPID key pair in `/etc/questline/questline.env` (`deploy/README.md`, Notifications); `deploy/set-env.sh` hides the private key. No keys, no push: toasts and ntfy still work.
- New tables `PushSubscription` and `Notice`, and `Account.notify` (migration `0010_notifications`, with row-level security). `@questline/planner/notify` holds the settings and the rule for what is due; the runner's `notifyTick` runs in the worker loop beside the nightly pass.
- Not yet run with real push keys or on a phone.

## 3.4.1

Everything free by default, and controls for how the planner spreads your tasks. A design change in the area of the planner (3.1 to 3.4), no change to the plan.

- **Paint what is taken** (owner's choice): every half-hour is now free unless you paint it. The Template tab paints Work and Unavailable (sleep, meals, anything else); Free (erase) clears. With nothing painted, every play day is free from 10:00 to 23:00, so the planner works before you paint anything. Change this day paints the same way, and Unavailable all day replaces Busy all day.
- **Your template is converted** (migration `0009_planner_tuning`): what was not painted free becomes Unavailable, work stays work, a busy-all-day date becomes one Unavailable window, and your play hours are set to cover the free time you had painted, so your plan stays the same. Checked by hand on sample data.
- **Tuning** (owner's choice: all four groups), a new tab on `/planner`, as rows of buttons:
  - Play hours (with Day 10–23, Evenings 18–24 and Any time) and play days (with Every day, Weekdays and Weekends);
  - Most tasks a day (default 6 h) and most a game or project a day (3 h), each with No limit;
  - Break after (90 min, or Never), break length (30 min), and the shortest block worth planning (30 min);
  - Spread: one task at a time (as before), or a bit of each every day, where each task gets its time over the days it can use.
    Save and plan saves and re-plans at once; Back to defaults. The Plan bar on Week says the current settings in one line.
- **Pins on a task** (owner's choice): in its details on the TODO page, "When to plan it" keeps a task to some weekdays and hours (say GTA 6 on weekends, COD after 20:00), inside the play hours. A pin that never fits leaves the task in "did not fit". Pins show in the task's history.
- New for existing plans: the 6 h daily limit is on by default; set No limit under Tuning to plan as before.
- Unavailable time shows in each day's strip, not as rows.
- `@questline/planner`: free windows are derived (`freeWindows`), the packer takes the tuning and pins, and `settings.ts` checks and reads the settings (stored as `Account.planner`). Task pins are `Task.planWeekdays`, `planFromMin` and `planToMin`.

## 3.4.0

The nightly AI goal pass, task 3.4. Every night the AI turns the packer's plain goals (the task's title) into a concrete goal for each block of the day, with a success criterion and the check-in question to ask when it ends.

- **When**: right after the 03:00 re-plan, the runner queues the `nightly_plan` job for today's blocks, once per date, and only when the day has task blocks. The quota governor runs it like any other job: Gemini first when it is set up, Claude Sonnet 5.5 at high otherwise (medium in lean mode). When Claude is paused it is skipped and the packer's plain goals stay. By hand: `runner enqueue nightly_plan '{"day":"YYYY-MM-DD"}'`.
- **What it writes**, per block with a task: a goal sized to the block's minutes (several blocks of one task split the work in order), how you know it is done, and one question answered with a tap or a number. Game objectives are named as your progress names them, never invented.
- **Applied at once** (owner's choice: level L2 for the planner), through a validator: only blocks of your account that have a task, are still planned and have not ended take a goal; text is cut to one line (goal 200 characters, the others 160). Each set of goals is recorded as an applied proposal tied to its AI run, with a revision per block, and the day's plan points at the run. Change budget: 48 blocks a call, 6 goal sets a day.
- **Undo** on `/planner`: a block with an AI goal says "Goal by the AI" with Undo, which puts back what it had before (the packer's goal, or the AI's previous one). Re-planning keeps the goals of blocks that come out the same.
- **The week view** shows each block's goal, the task it is for, "Done when" and "Check-in".
- **MCP tools**: `get_schedule` (one day's blocks with their tasks and goals, and that day's events, on your clock) and `set_block_goals` (the validator above). The validator lives in `@questline/planner/goals`, shared by the MCP server and the web app.
- Fix in the nightly pass: the goal job was never queued when the runner had no log (optional chaining skipped the call); caught by its test before release.
- Not run here: the job against a real model, to keep this week's usage. Its tools, validator, queueing and Undo are tested against Postgres, and the page in a production build. Escalation to Opus after two rejected plans (in the routing table) waits for check-ins: with goals applied at once there is no reject yet.
- No migration.

## 3.3.0

The slot packer, task 3.3. `/planner` now plans your days: your free time fills with half-hour blocks of your open tasks, around your work and calendar events. The blocks also fill the ICS feed of your plan (3.2).

- **Plan the next 7 days** on `/planner` > Week (owner's choice: a button, and every night). It plans today, from the next half-hour, and the six days after it, then says how much it planned and which tasks did not fit, due ones first ("1h short before it is due").
- **What fills the time** (owner's choice: open tasks): TODO-table tasks still open (not blocked), each up to its estimate, rounded up to the half-hour; a task with no estimate gets an hour. Tasks due within these days go first, soonest first, and only before their due date; an overdue one goes first of all. Then the rest by priority, due date, and age.
- **Breaks** (owner's choice): after 90 minutes of blocks in a row, the next half-hour stays free. A gap in your free time counts as a break. Meals and sleep: leave them unpainted on the template, as before.
- **Variety**: one game (or project) gets at most 3 h a day; the rest of the time goes to other tasks, or stays free. This and the 90 minutes become settings in Phase 4.
- **Fewer switches**: a block keeps the same task until its estimate, the cap or a break ends it, and the slots of one task merge into one block.
- **Work hours** become Work blocks, hard and never moved. Calendar events are not copied: they are in your calendar already.
- **A re-plan replaces only planned blocks that have not started.** Done, skipped and started blocks stay, and done or under-way time counts against the task's estimate. A block that comes out the same (same task, kind and times) is kept as it was, so its ID in the ICS feed and the goal the nightly pass gives it (3.4) stay. A planned block that ended counts for nothing until check-ins (3.6) say how it went.
- **Every night after 03:00** in your time zone the runner plans the coming seven days again (no AI involved); a runner that was down at 03:00 does it when it comes back. `runner plan` does it by hand.
- **Week view**: a planned day lists its blocks (game or project, the task as the goal, Planned, Now or Done) beside its events, and the day strip shows them. A Planned total sits beside Free to play.
- `@questline/planner` gains the packer (`pack.ts`, pure) and its database side (`store.ts`: the days, `packPlan`, the blocks), shared by the web app and the runner; `@questline/planner` now depends on `@questline/db`. The web planner reads its days through it.
- Fix: the plan feed escapes semicolons (`;`), which it wrote bare since 3.2.0; the test had the same slip.
- No migration: the blocks use the `DayPlan` and `Block` tables of 0.2, under row-level security since 0.2.1.
- The planner, runner and web Postgres tests, 3.2's link test included, were run on a local Postgres this time.

## 3.2.1

A release rule for work finished out of phase order, no change to the plan.

- **The release version only goes up.** A task finished after a later one (say 2.5 after Phase 3 is at 3.2.0) takes the next minor above the newest entry, and its entry and commit say "Task 2.5, finished late". Written in `CLAUDE.md` and at the top of this file.
- **The roadmap shows the release of each done step**: `release` in `docs/roadmap.json` (the task id plus `.0` when absent), on `docs/ROADMAP.md` and the `/progress` page.
- **Checked by tests**: the newest entry is the highest, equals the root `package.json`, and every done step's release has an entry.

## 3.2.0

An ICS feed of your plan, task 3.2. Your planned blocks as a calendar any app can subscribe to. The plan itself is made by the slot packer (3.3), so until then the feed is empty.

- **A private link**: on `/planner`, Calendars, "Your plan as a calendar" makes a link to subscribe to by URL (Google Calendar, Apple, Outlook). Blocks show with their kind as the title and the goal and success criterion in the description. Skipped blocks are left out. It covers a week back to eight weeks ahead, and tells apps to refresh hourly.
- **The link is a secret** (calendar apps cannot sign in): only its hash is stored, so it is shown once, when made. Make a new link to replace it (the old one stops working at once), or Turn off. A wrong or revoked link answers 404, the same as any other.
- Times are written in UTC, so every app shows them in its own zone.
- `@questline/planner` gains the calendar writer (escaping, 75-octet line folding).
- Database migration `0008_plan_feed`: `PlanFeed`, one row per account, under row-level security with a read by token hash (as for devices). Deploy runs it.
- Not run here: the Postgres test of the link (a new link revokes the old, one account's link never shows another's plan), because the local database refused the documented credentials. CI runs it.

## 3.1.0

Availability and ICS import, task 3.1: the planner's inputs. `/planner` now shows your real week instead of example data. The half-hour blocks come with the slot packer (3.3).

- **Week**: each day with its windows, its calendar events, and the free time they leave, as a 24-hour strip and a list. Previous and next weeks, and totals for free time, time taken by events, and work.
- **Template** (owner's choice: paint a grid): seven days of half-hour cells. Pick Free time or Work, then press and drag; a drag that starts on a painted cell erases. Copy Monday to Tuesday–Friday, Clear all, Undo changes, and Save template. On a phone, scroll from the times column; arrows and Space work from the keyboard.
- **Two kinds** (owner's choice): free time, which the planner fills, and work hours, which are hard and never moved. Sleep, meals and breaks come with the packer (3.3).
- **A date that differs** (owner's choice: it replaces the day): Change this day paints that date's own windows, or Busy all day, with an optional note. Back to template undoes it. Changed days are tagged.
- **Calendars**: add an ICS link (https, http or webcal; Google, Outlook and Apple guides on the page). The link is read before it is kept, and never shown back whole. Events are read from a week back to eight weeks ahead, again when you open the planner if over an hour old, or with Read now. A failed read keeps the events it had and says why. Up to 10 calendars.
- **What blocks time** (owner's choice): timed events take their time out of free windows. All-day events, and events the calendar marks free, only show.
- **Repeats and zones**: repeating events with excluded and moved dates, cancelled events dropped, IANA zones, Outlook's Windows zone names, and the feed's own zone definitions. Times are read in your time zone, taken from your browser on first open.
- **Safe fetching**: the server reads a link only if every address it resolves to is public, and connects to the address it checked, on every redirect; 15 s and 5 MB at most.
- New package `@questline/planner`: time zones, the template and its exceptions, ICS reading and fetching, shared with the planner jobs to come.
- Database migration `0007_planner_inputs`: the account's time zone, `AvailabilityDay`, `CalendarFeed`, and feed fields on `FixedEvent`, all under row-level security; an event can point only at a feed of its own account. `Account.icsUrls`, never used, is dropped. Deploy runs it.

## 2.4.2

Phone photos of the TV, and the French game. The owner reads GTA 6 on a PS5 that is not theirs, so they cannot take screenshots: they photograph the TV with the iPhone. And their game is in French (friends may play in English).

- **Photos of the TV**: the reader finds the bright screen in the dark room and cuts the photo to it, then keeps only thin bright strokes, the text (a white top-hat: glare, the scrollbar and the washed-out pink go), scaled by the brightest text nearby so faint and bright rows come out alike. On the owner's six photos, recognized words went from almost none to 55 of 81, mostly names; small values are read less often, as the photo blurs them. Screenshots, where no TV is found, are prepared exactly as in 2.4.1 and read the same.
- **Tip on `/gta6`**: fill the frame with the screen, hold it straight, avoid glare. An iPhone HEIC photo dropped on a PC now says to pick it from Photos on the iPhone or save it as JPEG, instead of a decoding error.
- **French**: accents are ignored when matching; the page "Progression / Statistiques", the story ("Progression dans l'histoire") and the overall figure ("Progression à 100 %") are read; trophy lists titled Trophées or Succès, cards marked Obtenu or Débloqué, French dates ("26 nov. 2026"), and Terminé for done.
- **Not yet in French**: the other 34 lines' names. The owner's 100% list is locked until the story is done, and the French guides could not be read; a guessed name would only miss, so none were added. Trophy names on a French PS5 are French too, so earned trophies there are noted as not in the pack, for a check.
- A share whose point was lost ("188%" for "18.8 %", the game always writes one decimal) is put back and left for a check.

## 2.4.1

Screenshot reading tuned on real GTA 6 screenshots sent by the owner. 2.4.0 had only seen a drawn page and one photo, and lost most values on a real one.

- **Checked on six real screenshots**, kept as test fixtures: the 100% Completion list (all 9 lines in view read and sure, and the game's 60.6%), a small Jason & Lucia page (the story), an achievements list (all 7 earned trophies and "32 of 55"), two vehicle grids and a gang page (nothing, as they hold no checklist line; "1 / 24" on a grid is the cursor).
- **Reading the image**: the game writes white and pale grey on pink and purple, so the reader takes each pixel's lowest colour channel rather than its brightness, and enlarges small images to 2560 pixels. This brought back the values the first try lost.
- **Real names**: the list's names end in Completed, Fully Completed or Cleared ("Bank Jobs Fully Completed"), and the story is a share ("100.0 %"); both are read now.
- **Thin slashes**: a slash that vanishes ("5" and "50"), reads as a bar, or reads as a 1 ("0/17" for "0 / 7") is handled, the last left for a check. Amounts written "189 916 $" are read.
- **Trophies**: the card reaches the Unlocked line, which sits about five name heights below the name. The list's total is shown, and an earned trophy whose name is not in the pack is noted.
- English screens only: one sample was in French, which the parser does not read.

## 2.4.0

Reading your GTA 6 screenshots, task 2.4. The game is on PS5, so the screenshot is read in your browser (owner's choice) and only its text goes to Questline. The image never leaves your device.

- **Read screenshots** on `/gta6`: pick them from Photos on the iPhone (owner's choice: save them there from the PlayStation App), pick them from a USB drive on the PC, or drop them on the box. Several at once work. Each file says what happened: read, already read, nothing found, or why it failed.
- **What it reads** (owner's choice): the 100% Completion list, the Progress and Stats pages, the Vehicles, Weapons and Animals pages' counters, and the PS5 trophy list. A line is found by its name, and its value beside it or just under it: `12/50`, `12 of 50`, `$45,000 / $100,000`, a lone number, or Complete. A trophy counts as earned only when its card says Earned or gives a date, and a trophy's counter (Cunning Stunts, 120/250) feeds its line.
- **Review**, as on `/camos`: readings wait under From your screen. Sure fields come ticked; unsure ones, and anything lower than what you have, wait for your tick. Nothing changes until you apply. A total that differs from the pack is kept for a check and noted (a Jason or Lucia tab may show one character's share), and the game's own overall figure is shown when the screen has it.
- **No CDN**: Tesseract (tesseract.js 7) and its English model are served by Questline under `/ocr/…`, cached for good. The first time, the browser downloads about 7 MB.
- **Checked on real OCR**: no real 100% Completion screenshot existed yet, so the parser was checked on Tesseract's own output of a GTA-style page drawn for the test (every line read) and of the one real Progress / Stats photo found online (locked, nothing read). Tesseract's default layout joined the page's two columns and dropped rows, so the reader uses sparse-text mode and cuts lines at wide gaps. "Copy what was read" on each file gives the text to send if a screen is misread.
- Item lists (each vehicle or animal) are not tracked: the pack does not have them yet (2.1).
- No database migration. The `Reading` table now also holds GTA 6 readings (`game` "gta6", `source` "upload").

## 2.3.0

Manual input for GTA 6, task 2.3. You can now put your real progress in.

- **Mark**: tap a line's square to mark it done; tap again to undo, and your earlier count comes back.
- **Count**: tap a line to open it (owner's choice), then use the step buttons or type the number the game shows (owner's choice). Dollar lines step by $1,000, $10,000 and $50,000. A count can go past the target, up to what exists.
- **Trophies**: tap the square to mark one. Those your counters already prove are locked.
- **Search and filters**: by name, then All, Not done, Started or Done, and a switch to order lines by the completion points still to earn (owner's choice). Search never turns up a hidden trophy you have not earned.
- **Keys**: `/` search, `j` `k` line, `Enter` open, `1` `5` `0` add, `-` take back, `Esc` close.
- Changes show live on your other screens, and two screens counting at once both count.
- No database change.

## 2.2.0

GTA 6 completion page, task 2.2. It shows your progress; marking it comes with 2.3, so it reads 0% until then.

- **New page** `/gta6`, in the menu and on the phone's bottom bar (Planner moves under More). The overall figure and the three groups on top.
- **Checklist**: the 35 lines in the game's order (owner's choice), each with your count, its target, a bar and the points it earns.
- **Trophies**, in a second tab (owner's choice), by grade. Trophies hidden in game stay hidden until you tap them (owner's choice).
- Some trophies follow from your counters: those sharing a line's counter, the story trophies once the story is done, A Long Road at 100% and the Platinum with the other 54. This Was No Boat Accident is left to a mark, since a mission follows its counter.
- Home shows your real GTA 6 figure.
- No database change: a line's count is the `counter` of its progress row.

## 2.1.1

Full redesign of the site, from the owner's mockups, before task 2.2. The look is now "Cartographic": dark moss and parchment, serif titles, cut corners and hairlines (`docs/DESIGN.md`).

- **New layout**: a menu on the left, the page in the middle, and on wide screens a live column with the AI budget, the last three AI runs and the current phase. On a phone, a top bar and a bottom bar with a More menu.
- **New Home**, now the start page: proposals waiting for you, your next quests (filterable by module) and your objectives. It shows only real data; there is no planner preview on it yet.
- **Tasks are now called Quests** on screen. The table is a checklist: edit in place as before, with square marks and the AI's latest comment under its quest.
- **Camos, Roadmap and sign-in** restyled. Camo totals are shown as figure blocks.
- **Preview screens** for Planner, Coach, Friends and Settings (owner's choice): example data, labelled as such, with their buttons off. Only the theme switch and sign out work, in Settings.
- **Themes**: moss is the default and no longer follows your system; parchment replaces the light theme, and navy is gone (owner's choice). A saved light choice becomes parchment.
- New fonts: Crimson Pro, PT Sans, Spline Sans Mono, served from the site.

## 2.1.0

GTA 6 knowledge pack, task 2.1. Questline now knows what 100% means in GTA 6. Nothing shows on the site yet: the completion page is 2.2.

- **New package** `@questline/gta6` (`packages/adapters/gta6`), loaded into the database on each deploy like the MW4 pack.
- **The 100% checklist**: the game's own 35 lines in its 3 groups (Story and Tasks, Exploration and Activities, Discovery), each with its target, its total when known, and its weight. The weights add up to 100, and the story alone is 50. Read from six post-launch guides that agree on every line.
- **The 55 trophies**, with grade, hidden or not, and chapter. The story trophies run in chapter order, A Long Road waits for 100%, and the Platinum waits for the other 54. A trophy that shares a counter with a line (Cunning Stunts: 250 stunts) points at it.
- **The 100% figure**, overall and per group, from your counters. A half-done line is assumed to count in part; check this against the game.
- Owner's choices: the checklist lines and trophies, not every single item (each flamingo, vehicle or animal); those can come in a later pack version. The game is on PS5 and Xbox only, so the desktop agent cannot capture it; you play on PS5, so screenshot reading (2.4) will take PS5 screenshots from your phone or a USB drive.
- To check in game: the story's mission count (guides say 91 or 109), the Smash 'n' Grab and WAiNK totals, and the Chapter 2 trophy's name, which the trophy source masks.

## 1.5.1

Plan change, on the owner's call. Nothing new is built.

- New **Phase 2, GTA 6 tracker**, before the planner: every completion in the game.
- New **Phase 4, Settings and customisation**: site options, AI management, subscriptions and configuration.
- Later phases move down: Planner is P3, CS2 P5, Minecraft P6, Autonomy P7 (the Claude-app connector is now 7.6), Adapter SDK P8, Stretch P9. Older entries keep the old numbers.

## 1.5.0

Proposals screen, task 1.5. What the AI suggests now has a place to be accepted or rejected: a **Suggested by the AI** panel above the task list (the owner's choice), shown only when something is waiting.

- Each proposal shows the AI's reason and its tasks, ticked. Untick what you don't want. **Edit** changes a task's title, estimate, priority and notes before you add it (the owner's choice). A task you already have open comes unticked.
- **Add** creates the ticked tasks, marked as the AI's, and turns down the rest. A task's history shows the AI's version, then your changes. **Reject all** takes an optional reason.
- What you took, changed or turned down is kept on the proposal. A proposal is decided once, even from two screens at once.
- Accepting and rejecting show live on your other screens. A new proposal from the AI appears when you return to the tab, or within a minute: the AI's server cannot signal the page yet.
- Fix: CI had failed on main since 1.3.0, because two test files loaded the MW4 pack into an empty database at once. Loads now take turns.

## 1.4.1

COD on standby, the owner's call: MW4 is not on this PC.

- The roadmap has a new step status, **on standby** (`[=]` in `docs/ROADMAP.md`, a paused mark on the progress page). A phase with only standby steps left is no longer the current one.
- 1.6, the camo strategist, is on standby, and so is checking 1.4 on real camo screens. 1.5, the proposals screen, is not COD-specific and stays next; Phase 2 follows while Phase 1 waits.

## 1.4.0

Screen reading through the desktop agent, task 1.4. MW4 camo screens are read on the gaming PC and wait on the Camos page until you apply them. Screens only: the agent never opens, reads or injects into the game.

- **Desktop agent** (`desktop/`, `@questline/desktop`), the questline module the plan gives Retakes Tools, runs on its own for now (`pnpm --filter @questline/desktop start`). It reads each new screenshot in Steam's folders (F12) and the game window on its own hotkey, Ctrl+F12 by default (owner's choice of both). `check` shows its setup and `read <image>` reads one file. Setup is in `desktop/README.md`.
- **OCR**: Windows' built-in OCR reads the labels. It misses the counters in MW4's font, so Tesseract reads those (owner's choice; one `winget` install). MW4's slashed zero reads as a 6 in Tesseract, so the agent checks each 6's shape. Tested on a real MW4 Career screen: all 10 counters read right.
- **Parser** (`readScreen` in `@questline/mw4`): finds the weapon, then pairs each camo name or challenge text with its nearest counter. It tells the mode from the counter's target, takes "Complete" under a camo as done and the weapon level as Military camos, and notes a target the pack does not know instead of guessing. No real Gunsmith camo screen was available, so it was written against a drawn one. The agent logs every screen it reads to `~/.questline/ocr.jsonl` so it can be tuned on real ones.
- **Review on /camos** (owner's choice): a "From your screen" panel lists each reading with its fields, what each would change, and the text it came from. Sure fields come ticked. Unsure ones, and counts lower than yours, wait for your tick. Apply or dismiss; applied changes are marked `ocr` and can be undone like any tap. A read count never unmarks a camo.
- **Server**: `POST /api/readings` takes the OCR text with a desktop-agent device token and parses it again itself, so a device sends text, never camo references. Each screenshot is stored once (by its SHA-256). `GET /api/readings` and `POST /api/readings/:id` serve the review. New `reading.changed` live event.
- Database migration `0006_readings` adds the `Reading` table, scoped by account with row-level security; the deploy applies it.
- Not in this task: the vision-model fallback for unsure fields, after-match screens and phone screenshots (plan inputs for later).

## 1.3.0

Manual input: counters and keyboard shortcuts on the Camos page.

- Each challenge that counts past one has a counter with −1, +1, +5 and +10, in a weapon's ladder and under Mastery. Levels, Prestige and single-match feats are still a tap.
- Counts are kept per mode (the owner's choice), since the targets differ: the mode buttons pick which count you see and add to. Two screens counting at once both count.
- Reaching the target marks the camo done, with what the ladder implies (the owner's choice). Tapping the camo undoes it and keeps the count, so −1 corrects a slip.
- Keys: `j` and `k` move between weapons, Enter opens one, Tab moves to a camo, `1` `5` `0` add 1, 5 or 10, `-` takes 1 back, `m` `d` `w` pick the mode, Esc closes.
- Database migration `0005_camo_counts` adds `Progress.counts`; the deploy applies it. The AI's progress reading includes the counts.

## 1.2.0

Camo grid, task 1.2. A new **Camos** link in the header opens `/camos` (the owner chose the matrix layout, with tap to mark).

- One row per weapon, grouped by class: Military and Special counts, then Gold, Platinum and Harmonic Break. Each class shows how many Golds it has toward Platinum, and the top line counts Gold, Platinum and Harmonic Break toward their gates.
- Tap a weapon for its full ladder: Military levels, Special challenges, completionist challenges and Prestige, with the text for Multiplayer, DMZ or Warzone. The 6 Mastery camos are below the table.
- Tap a camo to mark it done, tap again to undo. Marking fills in what comes before it on that weapon, and undoing removes what came after. Gates never fill in other weapons.
- Changes show live on your other screens, so a phone can sit beside the PC. Progress is stored per account.
- The pack now orders Military camos by level (1,043 edges, was 784).
- The three signed-in pages share one header. At phone width it hides the AI budget so the three links fit.

## 1.1.1

Fix: a deploy could serve the previous web build. Turbo keyed the web build on the web app's own files only, but the site also builds from the root `package.json` (the release version, since 0.11.2) and `docs/roadmap.json` (the progress page, since 0.11.3). So after 1.1.0 the build replayed from the cache: the footer still said 0.11.3, and the progress page still showed 1.1 as planned. The web build and tests now include those files. The MW4 pack itself loaded fine.

## 1.1.0

MW4 knowledge pack, the first step of Phase 1, started before the reset on the owner's call.

- New package `packages/adapters/mw4` (`@questline/mw4`). It holds the `mw4-camos@launch` pack: 37 weapons in 9 classes, each with 8 Military camos (by weapon level), 3 Special camos and Gold, Platinum and Harmonic Break. The challenges are written per mode (Multiplayer, DMZ, Warzone), each with the count it runs to. Also: 6 account-wide Mastery camos (Multiplayer and DMZ), Divergence, and the 4-camo Pyroclast Prestige track on every weapon. 684 objectives in all.
- Read from CODMunity's MW4 tracker and weapon pages on 2026-12-07. Every weapon keeps its source page and a confidence. Two weapons (Axion, Cronen Squall) come from page summaries, and JOKR's class is inferred, so those score lower. The in-game screens are the authority.
- The gates are data, with the tracker's rules (the owner's choice): Platinum needs Gold on every weapon of the class, Harmonic Break needs Platinum on 33 weapons, and Divergence and Mastery need Harmonic Break on 33 weapons. Gold needs the weapon's Military and Special camos. Each gate is its own objective, so the screens can show "6 of 9 Gold" or "Platinum 12 of 33".
- Rules only, no AI: `evaluate()` tells which camos are done, open or locked, and how far each gate is. A camo you have counts as done even where the pack says it should still be locked.
- `pnpm --filter @questline/mw4 pack:load` writes the pack into the database. It is safe to run again and keeps objectives that progress points at. `deploy.sh` runs it after the seed.
- Plan and roadmap corrected: 37 weapons, not 33. Mastery is 6 camos for the account, not 9 per weapon, and there is no Flashpoint camo. `PROGRESS.md` gains the Phase 1 table.

## 0.11.4

CI is on (the owner copied the template on 2026-12-07). Cleanup after it:

- The secret scan failed on pull requests with "Resource not accessible by integration": it lists the pull request's commits, and the workflow's token could not read pull requests. The template now grants `contents: read` and `pull-requests: read`, and the scan no longer tries to comment. Pushes to main were not affected.
- Removed two entries committed by mistake: a pointer to a Claude Code worktree (`.claude/worktrees/ai-runner`, a commit id only, no files) and a Windows download mark (`ci.yml.template:Zone.Identifier`). `.gitignore` now skips both kinds.

## 0.11.3

Progress page, as in the first preview (the owner's call). Signed-in users open it from a new Progress link in the header, next to Tasks.

- `/progress` shows the roadmap. The overview lists each phase with a progress bar, its step count and its gate. A tab per phase lists its steps, marked done, in progress, waiting or planned, with their notes and the green milestone lines. The current phase is marked; between phases, it is the next one.
- The page reads `docs/roadmap.json` when the site is built, the same file as `docs/ROADMAP.md` and the README block, so they always agree. A deploy after a roadmap change updates it. A web test checks the file's shape.
- It works without JavaScript: the tabs are links (`/progress?phase=p1`). Light and navy themes, and the phone layout, follow the rest of the site.

## 0.11.2

The site shows the release version, here 0.11.2. It used to show the web app's package version, which stayed at 0.9.0 because 0.10 and 0.11 did not change the web app.

## 0.11.1

The owner's decisions on the Phase 0 review. The phone test passed, so Phase 0 is complete.

- **AI executor.** `claude` and `agy` now run in their own service, `questline-ai.service`, as the new `questline-ai` user. That user has no env file and cannot read `/etc/questline`, so the AI can no longer reach a database password, even through a tool that slips past the lock-downs. The runner keeps the database and sends one job at a time over `/run/questline-ai/executor.sock`, which only the two users can open. If the runner goes away mid-run, the executor stops the AI. `deploy/ai-user.sh` creates the user and moves the CLIs, their versions and their sign-ins, so nothing is signed in again; `--undo` puts them back. Without `RUNNER_EXECUTOR`, the runner still runs the AI itself, as in development.
- **Off-site backups.** `deploy/pull-backups.sh <ssh-host>`, run on your PC, fetches new nightly dumps over SSH, checks each one and keeps 60 days. `deploy/README.md` has a "Backups" section with a daily Windows task.
- **Plan and roadmap.** Phase 1 gains 1.5, a proposals screen to accept or reject what the AI suggests, before the camo strategist (now 1.6). The Claude-app connector moves to Phase 5 (5.6). Phase 0's milestones are reached.
- `deploy/README.md`: the AI runner and Gemini steps use `questline-ai`, and a new "Move to the AI user" section covers the existing install.

## 0.11.0

Phase 0 review, in `docs/reviews/phase-0.md`. Done before the reset, on the owner's call.

- Gate: a test AI run lands in the ledger, on Claude and on Gemini. The phone half waits for the owner.
- Row-level security covers every account table, and the services cannot bypass it. The safety rules hold.
- Open decisions for the owner: the proposals screen (needed by 1.5), a separate user for the AI CLIs, off-site backups, and the Claude-app connector.
- MCP `comment`: at most 10 AI comments per account per hour. It was the only AI write without a cap.
- The CI template starts a throwaway Postgres, so the row-level security, MCP and runner-store tests run there instead of skipping. It also checks the roadmap.
- Stale notes in the task list and roadmap corrected (0.1, 0.7, 0.9).

## 0.9.3

Fix: Gemini runs could not use Questline's tools. Without anyone to approve them, `agy` refused every MCP call, then reported SUCCESS with no result. Found and checked with a probe on the VPS, with the owner's OK; the probe was removed afterwards.

- For each Gemini run, the runner grants exactly the job's tools in `agy`'s settings (`mcp(questline/<tool>)`). It also installs a gate hook, `apps/runner/agents/agy-gate.cjs`. The gate allows only those tools, reading their descriptions, and `finish`, which returns the result. It denies everything else, so the shell, files and web stay off limits, as with Claude. The runner removes both afterwards and keeps the owner's own settings and hooks.
- A Gemini run that ends without the structured result now counts as failed, so Claude takes the job.
- Checked live: Gemini's `ping` read the profile and tasks through MCP and returned the structured result.

## 0.9.2

Fix: Gemini never ran on a fresh `agy`. `agy` creates its MCP config as an empty file, which the runner refused to read, so every Gemini run failed at once and went to Claude. An empty file now counts as no servers. The runner log now keeps Gemini's error, which the Claude retry used to overwrite. `set-env.sh` names the runner restart for `RUNNER_*` and `TZ`.

## 0.9.1

Gemini first, to keep Claude usage for the owner (the owner's choice).

- With `RUNNER_AGY_BIN` set, every job runs on Gemini through `agy` at its normal effort, whatever Claude's windows say. `RUNNER_PREFER=claude` restores the plan's Claude-first table.
- A failed Gemini run sets Gemini aside for 6 hours if `agy` is not signed in, 1 hour if its quota ran out, or 15 minutes for other errors. The run goes back in the queue and runs on Claude, under the quota governor.
- Gemini runs reach Questline's MCP tools too. Before each run, the runner adds a Questline entry with the run's header to `agy`'s own MCP config, readable only by the `questline` user, and removes it afterwards. Other servers in that file are kept.
- `agy` runs with `--sandbox` and `--disable-slash-commands`, and gets the house rules in its prompt.
- The parser now reads `agy`'s real result line (status, response, conversation id, turns, tokens) and its `AGY_ERROR` line. It tells a missing sign-in from a quota stop; this was checked against `agy` 1.5.24 on the VPS.
- `deploy/README.md` gains a "Gemini" section: install `agy` for `questline`, sign it in, switch it on, test it. `set-env.sh` checks `RUNNER_AGY_BIN` and `RUNNER_PREFER`. `runner.sh status` shows the provider of each run.

## 0.10.1

Deploy steps that cannot be gotten wrong. A broken `sed` line had emptied the nginx file, and certbot was given the main domain, which put another site in Questline's place.

- `deploy/nginx-site.sh <address>` writes Questline's nginx file and attaches or issues the certificate for exactly that address. It refuses an address that another site serves or that does not point to this server. It never edits another site's file, saves the previous Questline file, and puts it back if nginx rejects the new one.
- `deploy/set-env.sh <KEY> <value>` changes one setting in the env file and checks Steam IDs, `APP_URL`, time zones and tokens.
- `deploy/runner-token.sh` checks that Claude Code is signed in for `questline` with the subscription, finds the owner's account, creates the runner's MCP token and stores it.
- `deploy/README.md` is rewritten: which part you need, one exact command per step with what you should see, the Claude sign-in through `claude auth login --claudeai`, and a "Something went wrong" section.
- `bootstrap.sh` takes ownership of the whole checkout. `app-role.sh` also restarts the runner when it is on.

## 0.9.0

AI runner with the ledger and the quota governor.

- New `apps/runner`. It runs queued AI jobs with `claude -p` on the Pro plan, never `--bare`, with the model and effort pinned per job. The AI sees only the MCP tools its job allows, reaches Questline through a private per-run token file, and gets no secrets or API key in its environment.
- The queue and the ledger are one table. Each `AiRun` row goes from queued to running to its outcome, with tokens, turns, tool calls, cost estimate, duration, the result, and the 5-hour and weekly usage before and after. The runner works only for the owner's account.
- Every `claude -p` run reports both usage windows. The runner stores them as usage readings, so the numbers stay fresh without the status line.
- The quota governor (new `packages/ai`) follows the plan:
  - modes: Normal, Lean (5 to 15 points ahead of pace) and Claude paused (more than 15 ahead, or 85% of the week used);
  - caps on Questline's share of the week: 5% for answers on demand, 15% for scheduled jobs;
  - nothing starts above 80% of the 5-hour window, except answers on demand, which switch to their lean model;
  - heavy jobs run at night only;
  - Opus jobs, and any job estimated above 3% of the week, wait for your OK.
- A run stopped by a plan limit is queued again for the reset.
- One job for now: `ping`, the phase 0 gate test. It reads your profile and tasks through MCP. The full routing table is in place for the jobs that come with later phases.
- Commands: `deploy/runner.sh status | enqueue <job> | approve <runId> | cancel <runId>`.
- AI budget in the web header: the mode, week and 5-hour usage, and queued or waiting jobs, with the details in its tooltip. It updates when the status line posts and once a minute.
- Deploy: `questline-runner.service` runs as the `questline` user. It starts once `RUNNER_MCP_TOKEN` is set; `deploy/README.md` has the one-time sign-in steps.
- Gemini through `agy` is wired with a pseudo-terminal but not yet used by any job, and its output format is still unchecked.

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
