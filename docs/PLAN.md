# Questline — Game Progression Tracker & AI Walkthrough (Master Plan)

Dec 4, 2026 · @Evan · Draft v1

## Summary

Questline (working name) is one hub for every grind: a shared objective graph for COD camos, Minecraft quests, CS2 skill and your own projects. The AI keeps a detailed walkthrough current in a TODO table you can edit. It also turns that walkthrough into a half-hour plan around your real schedule.

It plugs into what you already run: the tools hub login, the Retakes Tools Windows app, your VPS, your CS2 servers and your NeoForge Minecraft setup. The AI runs on your own Claude Pro and Google AI Pro plans, not on a paid API by default. Friends can join too, with their own AI.

| Decision | Choice | Why |
| --- | --- | --- |
| Home | Its own app, signed in through the hub with the same Steam login | One login everywhere, the hub stays lean, one desktop app, one server |
| Stack | TypeScript monorepo: Next.js 16, Prisma 7, PostgreSQL, Redis + BullMQ, Socket.IO | Your repause and Repost stack; Postgres and Redis already run on the VPS |
| AI access | `claude -p` on Claude Pro, `agy -p` on Google AI Pro, and Questline as a custom connector in the Claude app; friends bring their own AI | Uses your plans, and lets you talk to the walkthrough from your phone |
| AI guardrails | Rules own the state; the AI writes proposals tied to real IDs; every change is versioned | No invented tasks, full history, one-click revert |
| COD | Quick manual entry + screenshot OCR, overlay in its own window | Ricochet: nothing touches the game process |
| Minecraft | Quest-book import and a watcher on your server first, then a NeoForge 1.21.1 companion mod | ATMons and your server both run 1.21.1 on NeoForge |
| CS2 | Reuse the hub's FACEIT, Leetify, Premier and GSI; add history, demo metrics and a coach | Most of the plumbing exists |
| Autonomy | Levels L0 to L3 per area, starting at Suggest | Autonomy grows where proposals keep getting accepted |
| Friends | Invite-only accounts; each friend brings their own AI or uses rules only | Your Pro plan can't serve other people |
| Usage | Questline's AI takes a capped share of your Pro week, follows your pace, and asks you before heavy jobs | Your own use comes first |

Build order: foundations, COD tracker, planner, Minecraft, CS2, autonomy loop, then the adapter SDK. A first usable version lands around week 4 (estimate, see Roadmap). Your first goal is a camo milestone, which this order reaches first.

## Starting point: what exists and what I assumed

Most of the plumbing already exists in your projects, so Questline mainly connects it. I could not open tools.evanhz.fr from this session (blocked by its network policy). This inventory comes from your portfolio repo, which documents the hub as tools.retakes.fr. You confirmed they are the same hub.

| Existing asset | What it gives Questline |
| --- | --- |
| Tools hub (Stream Toolbox codebase) | Steam OpenID login, one space per account, WebSocket, FACEIT and Premier found from the Steam login, Leetify, CS2 GSI |
| Retakes Tools Windows app (self-updating Node SEA) | Becomes the desktop agent: game detection, GSI, screenshot OCR, Minecraft save watcher, overlay, local AI runner |
| CS2 Caster HUD lab | demoparser2 pipeline, FACEIT Data API client, trained models |
| VPS | PostgreSQL, Redis, nginx + certbot, systemd services, AMP, the NeoForge 1.21.1 Minecraft instance |
| RE5-panel | Minecraft instance management, Steam admin pattern |
| RE5 plugin + retakes.fr | Practice and duel modes, 160 grenade lineups: ready-made CS2 training content |
| Discord bot (discord.js) | Reminders and check-in buttons |
| Pokémon challenges (play.repause.fr) | Precedent: a client reads game state, a server applies rules; a future adapter |
| rush\_re5\_01 night run | Precedent for unattended Claude Code work on a schedule |
| evan collector | Time per project from Claude Code logs, for automatic "self work" tracking |
| Plonge | Job-search pipeline: remote-work tasks and evidence |

Assumptions, now confirmed in Your answers:

- tools.evanhz.fr is the same hub as tools.retakes.fr: confirmed.
- You play COD on PC: confirmed, on Steam.
- You play ATMons on your server, which may move from the VPS to a dedicated machine.

Facts checked today that changed the design:

- Claude: signed in with your plan, `claude -p` and the Agent SDK draw from your subscription limits; a planned separate credit is paused ([Anthropic help center](https://support.claude.com/en/articles/15036540)). Plan access cannot be offered to other users, so your plans serve only your account and friends bring their own AI.
- Gemini: Gemini CLI stopped serving the Google AI Pro tier on June 18, 2026, and Google points to Antigravity CLI (`agy`) instead (search result, not opened).
- MW4: no public stats API exists; current camo trackers are manual. The camo track spans Multiplayer, DMZ and Warzone (search results, not opened).
- ATMons: Minecraft 1.21.1 on NeoForge, built on ATM10 with Cobblemon 1.7 and FTB Quests; 1.2.0 is the newest file listed (search result, not opened).
- CS2: Leetify now has a public API (key from its developer page, registered users only), next to the FACEIT Data API v4 and Valve's match-sharing codes.

## Architecture

&#91;embedded content: architecture · inputs, engine, data and AI\]

Read it top-down: the inputs on the first row become events, the engine applies the rules and owns all state, and the AI on the bottom row changes state only through validated proposals on the MCP server.

## Components, stack and data model

Seven deployable parts share one PostgreSQL database and one event stream. Everything server-side runs on your VPS as its own app next to the hub, the AI runner included. The desktop agent lives on your gaming PC and keeps heavy local work, such as OCR and demo parsing, off the VPS.

| Component | Runs on | Built with | Job |
| --- | --- | --- | --- |
| web | VPS (nginx to Node) | Next.js 16, React, PWA with Web Push | TODO table, planner, walkthrough, chat, settings |
| api + realtime | VPS | Next.js route handlers, Socket.IO gateway | Device API, live updates to every open screen |
| worker | VPS | Node, BullMQ on Redis | FACEIT, Leetify and Steam pollers, scheduler, notifications, AI job queue |
| mcp | VPS | MCP TypeScript SDK, Streamable HTTP | Tools for `claude -p`, `agy -p` and the Claude-app connector |
| ai-runner | The VPS for your jobs; friends' copies run in their desktop agents | Node wrapper around `claude -p` and `agy -p` (node-pty) | Runs each AI job on its owner's plan or key, writes the ledger |
| desktop agent | Gaming PC | Module of the Retakes Tools app | Game detection, GSI, OCR, demo parsing, save watcher, overlay, localhost bridge |
| game add-ons | Minecraft client and server, your CS2 servers | NeoForge mod (Java 21), CounterStrikeSharp module (C#) | In-game events, HUD, commands, drills |

Repository layout (pnpm + Turborepo, as in rosswriting):

```text
apps/        web  worker  mcp  ai-runner
packages/    core (graph, rules, scheduler)  db (Prisma)  adapters/{mw4, minecraft, cs2, steam}
agents/      CLAUDE.md  skills/  schemas/  jobs/
mods/        questline-link (NeoForge 1.21.1)
plugins/     cs2-coach (CounterStrikeSharp)
desktop/     questline module for Retakes Tools
```

Core tables:

| Table | Holds | Key fields |
| --- | --- | --- |
| account | You, and invited friends | steam\_id, faceit\_id, leetify\_id, activision\_name, mc\_uuid, ai\_mode, ai\_key (encrypted, optional), time\_zone |
| share | What a friend may see | owner, friend, scope: availability, a goal or one game's progress |
| device | Desktop agent, mod, server plugin | token\_hash, kind, last\_seen |
| knowledge\_pack | Versioned game data | game, version, content (weapons, camos, quests, recipes), sources, confidence |
| node, edge | The objective graph | node: pack\_ref such as `mw4:han86:gold`, criteria; edge: requires, unlocks, N-of-M gate |
| progress | Your state per node | state, counter, target, source, updated\_at |
| event | Raw ingested facts | type, payload, device, occurred\_at, idempotency\_key |
| task, task\_rule | TODO rows and their auto-complete rules | see the TODO table section |
| comment | Threads on tasks | author (you or an AI run), body |
| revision | Every change to anything | entity, before, after, actor, reason |
| proposal | AI change sets | ops, status, autonomy level applied |
| ai\_run | The AI ledger | job, trigger, provider, model, effort, tokens, duration, outcome |
| session | Play and work sessions | game or project, start, end, detected\_by, debrief |
| metric\_snapshot | Evolution series | series, value, at |
| availability\_rule, availability\_day, calendar\_feed, fixed\_event | Planner inputs | weekly window (free or work), a date that replaces the week, an ICS feed and its events (all-day and free ones only show) |
| day\_plan, block | Planner output | start, end, kind, goal, success criterion, status, check-in |

Event pipeline:

1. A source sends an event with an idempotency key, such as `mc.quest.completed`, `mw4.camo.progress`, `cs2.match.finished` or `session.started`.
2. The game adapter's reducer updates `progress`, and gates such as Platinum or Divergence recompute.
3. Task rules evaluate; matching tasks complete with the event attached as evidence.
4. Triggers enqueue AI jobs only when the route changes, a step stalls or a schedule fires.
5. Socket.IO pushes the change to every open screen, the overlay and the Minecraft HUD.

Security:

- Devices pair through a "link this PC" code, as in Stream Toolbox; only token hashes are stored.
- FACEIT, Leetify and Steam Web API keys stay in the server environment. The client mod holds no secret, since it talks to the local agent; the server copy uses its own device token.
- The MCP connector uses OAuth per person, so each connector sees only its owner's data, and every write goes through the proposal validator. Every row carries its account, with Postgres row-level security as a backstop.
- The build reuses your scan-secrets step.

## COD MW4 and Warzone: camo grind tracker

Camo progress becomes a dependency graph per weapon, fed by quick manual entry and screenshot OCR. The AI then orders the grind so Gold, Platinum and Divergence land as early as possible.

&#91;embedded content: MW4 camo ladder for one weapon · 3 gates\]

Each weapon climbs Military, Special, Gold, Platinum, then Harmonic Break. The gates make the order of the grind matter: Platinum waits until the whole class has Gold, Harmonic Break waits for Platinum on 33 weapons, and Divergence and the Mastery camos wait for Harmonic Break on 33 weapons.

### Knowledge pack `mw4-camos` (one version per season)

Corrected in task 1.1 (2026-12-07) from CODMunity's tracker and weapon pages; the first version of this section said 33 weapons, 9 Mastery camos per weapon and a Flashpoint camo.

- 37 weapons in 9 classes at launch. Each weapon carries its 8 Military unlock levels, 3 Special challenges, and its Gold, Platinum and Harmonic Break challenges, each with a Multiplayer, DMZ and Warzone version. Completionist challenges are set per class, with a few weapon exceptions.
- Account-wide: Divergence, once, and 6 Mastery camos, 3 in Multiplayer and 3 in DMZ. Pyroclast is a 4-camo Weapon Prestige track on every weapon, with no gate.
- Gates are data: Platinum needs Gold on every weapon of the class, Harmonic Break needs Platinum on 33 weapons, Divergence and Mastery need Harmonic Break on 33 weapons. The tracker's FAQ disagrees on some of these, so each gate carries a confidence to check in game.
- Each rule stores its source and a confidence. Third-party guides disagree on some names and counts, so the in-game Career and Gunsmith screens are the authority.
- Season weapons arrive as a new pack version; whether they count toward the gates is a flag.

### Tracking inputs, from most to least manual

| Input | How it works | Your effort |
| --- | --- | --- |
| Quick entry | Weapon grid; tap a camo; +1, +5, +10 counters; keyboard shortcuts; works on a phone as a second screen | Seconds per update |
| Screenshot OCR | A desktop-agent hotkey captures the game window, runs Windows' built-in OCR for labels, Tesseract for counters, and a layout parser; you confirm on the camo page, after a toast. Built in task 1.4 with a screen copy instead of Windows Graphics Capture (borderless or windowed); the vision-model fallback for unsure fields is not built yet | One key per screen |
| Steam screenshots | Press F12, Steam's own screenshot key; the agent watches Steam's screenshot folder for MW4 and parses new camo screens the same way | One key, no extra hotkey |
| After-match capture | Same pipeline on the after-action screen, for XP and challenge ticks | Optional, one key |
| COD app screenshots | Share from your phone to the PWA; same parser | When away from the PC |

### What it shows

- Per-weapon ladder with live counters, for example "Longshots 23/50".
- Platinum readiness per class ("Assault rifles: 6/9 Gold"), the Platinum and Harmonic Break counters (x/33) and Divergence.
- Mastery per mode, and a forecast date per milestone from your measured pace.

### AI camo strategist (weekly, and after each patch)

- Finishes a class's Golds together so its Platinum opens early.
- Batches weapons whose next challenges share a mode, map size or style: longshots, headshots, mounted, suppressed.
- Takes the cheaper route when a challenge offers a Multiplayer or DMZ alternative.
- Lines up heavy grinding with Double Weapon XP events and your XP tokens.
- Writes each planner block's goal: weapon, challenge, playlist, expected matches and a fallback.

Never: no scraping of Activision endpoints, no memory reads, no injected overlay (Ricochet). The overlay is a separate always-on-top window in borderless fullscreen, or your phone.

## Minecraft: All the Mons, and any FTB Quests pack

The pack's own quest book becomes the walkthrough graph, so the AI paths over real quest IDs instead of guessing. Inputs arrive in three steps: import, file watching, then a companion mod.

### 1. Quest-book import (no mod)

- Parse `config/ftbquests/quests/**/*.snbt` from the pack: chapters, quests, tasks, dependencies, rewards, optional flags.
- Store it as knowledge pack `atmons-quests@<pack version>`. On a pack update, diff by quest ID and carry your progress over.

### 2. Server-side watcher (no mod)

- On your Minecraft server, a small watcher reads `world/advancements/<uuid>.json` for each player.
- It also reads FTB Quests team progress and Cobblemon player data for the Pokédex; exact paths to confirm on your install.
- It posts each change to Questline over HTTPS with its own device token, so moving the server from the VPS to a dedicated machine only means installing the watcher there. Friends who play single-player get the same from the desktop agent, which reads their local saves.

### 3. Companion mod: Questline Link (NeoForge 1.21.1, Java 21, client and server)

| Part | Detail |
| --- | --- |
| Listens | NeoForge advancement events; FTB Quests `ObjectStartedEvent` and `ObjectCompletedEvent`, server side; Cobblemon captures, Pokédex changes, evolutions and battles; dimension changes; crafting |
| Exports | The full recipe graph and tag registry (`/ql export`), so the AI computes exact material trees |
| HUD | Current step and progress on a toggle key; a Walkthrough screen with the next 5 steps and a materials checklist against your inventory |
| Commands | `/ql next`, `/ql done`, `/ql skip`, `/ql ask <question>` (answer arrives in chat), `/ql where <item>` |
| Waypoints | Pushes targets to Xaero's Minimap or JourneyMap when installed |
| Transport | Client to the localhost desktop agent, then to Questline; server straight to Questline with its device token; players link with `/ql link <code>` |
| Server extras | Progress per FTB team for you and your friends; the restart schedule goes to the planner |

FTB Quests now also fires these events on the client, and re-fires them when a team's progress recalculates. The mod therefore listens server-side only and keys every event by quest ID and team.

The server copy is built to work alone, so friends without the client mod still get the `/ql` commands and answers in chat. The client copy adds the HUD and the Walkthrough screen.

### Pathfinding

- Quests, recipe dependencies and advancements form one graph.
- Each node gets a time estimate, refined from your measured pace per chapter.
- The AI routes toward the goal you pick: full pack completion, a Pokédex target, or a tech milestone.
- Each step carries its quest IDs, a materials list from the recipe graph, tips and a checkpoint.
- Built in 5.4 (rules only): the goal is the whole book or one chapter. A quest is worth itself plus the quests it opens, and costs the default minutes of its tasks times the player's own pace in that chapter (median gap between their completions, once five are known). The best value per minute goes first, with a nudge to stay in the chapter. The AI's refinement (grouping, tips) comes with the tailored walkthrough (5.10).

### 4. Walkthrough, builds and ghosts (added 2026-12-10)

The quest book says what to do; a walkthrough says how, in order, down to the small details. Four layers, each usable on its own:

1. **Default walkthrough (5.6, 5.7).** One written route for the whole pack, from the first quest to the last: chapters, steps, details, tips and checkpoints, interactive on the website (open, check off, search).
2. **Builds and machines (5.8).** The constructions and automation worth making (farms, auto-crafting, storage, processing), each with materials and build steps, tied to the step where it pays off.
3. **Tailored walkthrough (5.9, 5.10).** The mod reports the player's situation in depth; the AI rewrites the default route for them: steps skipped, reordered or added, materials checked against what they own. It writes proposals through the validator, as everywhere.
4. **3D and ghosts (5.11, 5.12, 5.15, 5.16).** Builds are viewable on the website in 3D (turn, layers, materials, step by step), some generated by the AI after validation. An item in game, the *remote*, places a *ghost*: a transparent, non-solid copy on the server that the player can move, rotate, hide or remove, and that disappears by itself once the real build matches it. A *builder storage* block, linked to a ghost with the remote (added by the owner, 2026-12-10), builds it for you once it holds every material the ghost needs: block by block, fast and animated, taking each block from its storage. Ghosts appear in the tailored walkthrough on the steps that need a build.

Built in 5.6 (`walkthrough.ts` in `@questline/minecraft`): the default walkthrough as data the page (5.7) renders: chapters, then steps (each linking its quest ids), each with what to do, why, what to bring and its details (tips, warnings, checkpoints, each marked book, rules or ai). Rules over the quest book write it; the runner's `walkthrough` job adds notes that a validator checks (known kinds, plain short text, no links, only items the chapter names). Recipes and the wiki wait for a source: the mod's recipe export, and a wiki the owner picks.

Built in 5.8 (`builds.ts`, `items.ts` and `builds-store.ts` in `@questline/minecraft`, the runner's `builds` job): the builds library. The owner chose AI drafts, checked, then reviewed. Up to four builds per walkthrough chapter, each with a kind (farm, processing, auto-crafting, storage, power, other), what to place, what else to gather, build steps and the step where it pays off. A validator keeps a draft only when its step is real and every item is one the pack has. The pack's items come from its files: `quests:import` reads every mod jar and the pack's KubeJS data (item models, English names, one recipe per item) and marks items the KubeJS scripts name, since those recipes may differ in game. Drafts wait as a proposal on the owner's account; the runner adds the accepted ones to the shared library with what the machines cost, one recipe down. The exact recipes come with the mod's export (5.9).

Built in 5.9 (Questline Link 5.9.0, `situation.ts` in the web app, `recipes.ts` and `recipes-store.ts` in `@questline/minecraft`, the runner's recipe step): the player's situation in depth. For each linked player the mod sends their inventory (with armour, offhand and ender chest), dimension and chunk, Cobblemon's Pokédex and their recipe book, at login, every 5 minutes when it changed, at once on a dimension change and on `/ql sync`; the server turns each kind on or off in its config and each player with `/ql share`, and a kind turned off is cleared on Questline. It lands on the account the player linked and shows on `/atmons` with advancements per mod (the tech milestones). The recipe graph comes from the server itself: `/ql export` (operators) and an export at start whenever the recipes changed send every recipe and item tag as loaded after the pack's scripts; the runner writes them as shared data and gives each item the recipe the server really loads, so the builds' costs no longer guess for scripted items. The tailored walkthrough (5.10) reads all of this.

Built in 5.10 (`tailor.ts` and `tailor-store.ts` in `@questline/minecraft`, the runner's `tailor` job, For you on `/atmons/walkthrough`): the tailored walkthrough. Rules first, on every look and for every account: the walkthrough's steps follow the player's route (goal, pace, value per minute), without the steps done, set aside or outside the goal; an optional step sits beside the route's step before it, after what it needs; a chapter that comes back later in the route is a new run of steps; each item to bring shows how many the last linked player holds, tags resolved from the recipe export. Then the AI (owner's choices): when the game moved (5 quests done, a new chapter or dimension, what the player holds of what the next steps ask for), at most once every 2 hours, Sonnet at medium reads the next 15 steps and the player's situation and returns skips, moves, added steps and notes. A validator keeps only changes to steps it was shown, moves that put no quest before what it needs, added steps with a new key, plain text and only the pack's items, within a budget of 12 a run; what passes applies at once as an applied proposal at L2, each change undoable on the page. A skip hides the step in For you only: its quests stay on the route, in `/ql next` and in the book. The game moving is judged on the rules' order alone, so the AI's own changes never trigger a run.

Built in 5.11 (`structure.ts`, `nbt.ts`, `blocks.ts`, `block-files.ts` and `structures-store.ts` in `@questline/minecraft`, a page per build at `/atmons/builds/<key>`, `/ql capture` in Questline Link, the runner's structures step): builds in 3D. One structure format for the site, the runner and the mod (`docs/structure-format.md`): a size up to 64 a side, a palette of block states, and the blocks that are not air, at most 32,768. The owner sends a build's structure two ways (owner's choice: both): a structure block's `.nbt` file uploaded on the build's page, or a capture in game between two corners (`/ql capture pos1`, `pos2`, then the build's key; operators, the owner's server only), read with the game's own API. Either waits on the owner's account until the runner checks it again and publishes it as shared game data; models follow their build to the next pack version. The viewer (three.js) draws the pack's real textures (owner's choice), read at import from the mods' jars, the pack's KubeJS assets and, for vanilla, a client jar given with `--assets`, and served to signed-in accounts only: each blockstate's variant turned as it says, one box per block (the union of its model's elements) or crossed planes for plants, faces hidden between full blocks, flat shading. Turn, zoom, whole or layer by layer from the bottom up (owner's choice), each layer's new blocks counted and the ones below dimmed, with the materials (every block counted as the item that places it) and the build's written steps beside it. The AI's own structures are 5.12.

Built in 5.12 (`ai-structure.ts` in `@questline/minecraft`, the runner's `structure` job, a review on each build's page): the AI's own structures. While `RUNNER_STRUCTURE` is on, the runner asks for one build at a time, in walkthrough order: every build but a real one and the owner's own (owner's choice, 5.15.1): builds with no model first, then those that show only their machines in a row, then the other models Questline drew. The AI is given the build, its parts with the properties their blockstates take, and the limits, and draws shapes (block, line, box, shell, edges) over a palette; Questline turns them into the structure format. The block list and the size limit decide: every block is one the pack's files have, none is a creative or admin block, each property takes a value its blockstate file uses, every machine of the build is placed, at most 64 a side and 32,768 blocks. A drawing turned down is asked again with the reason, up to three times; the AI may answer that it cannot draw the build, and is not asked again. What passes waits as a proposal on the owner's account, shown in 3D on the build's page with Accept and Turn down; accepted, the runner publishes it as the build's structure (source `ai`), unless the owner's own upload or capture is there; the library's import never replaces it.

Built in 5.15 (`Ghost`, `Ghosts`, `Builder`, `Remote` and the client half's `GhostRenderer` in Questline Link, `GET /api/minecraft/builds`): ghost structures in game. `/ql ghost <key>` fetches a build's structure from Questline and places it, for one player, where they look; `/ql ghost` alone offers the builds of their current walkthrough step. The ghost turns (blocks and their direction properties), moves, hides and is removed by command or with the remote, a vanilla compass the player marks with `/ql remote` (no new item, so the mod stays optional for players). The server checks it against the world each second and drops it once every block matches (same block, same facing and shape). The client half draws it translucent, per player, through NeoForge's level render event; a player without the client mod is told to install it. A builder storage is any item storage within 16 blocks of the ghost, linked with the remote: once it holds every block still to place, it builds them bottom first at 10 a second, taking each from itself, only while its player is online, only on air or replaceable blocks, and only where that player may build (spawn protection, world border, adventure mode, NeoForge's place event for claim mods). Ghosts and their storage are kept in the world folder. Assumed until the owner confirms: drawn by the client half, vanilla items, air only at 10 a second, commands and the walkthrough to pick.

Built in 5.16 (`StepBuilds`, `GhostRequest`, `POST /api/atmons/ghost`, `POST /api/minecraft/ghosts`, Questline Link 5.16.0): a walkthrough step shows its builds in 3D on the spot, with what to gather, and a Ghost in game button. The request waits for the account's linked players for a day; Questline Link asks every 10 seconds for its online linked players and places each ghost where its player looks. The walkthrough page also opens on Up next (the next step that counts, ready to act on), keeps a bar in reach (search, filters, go to chapter, next step), and lays an open step out in two columns: what to do, and what to bring and build.

The mod stays server side first: a ghost is rendered per player and never blocks or changes the world by itself. Only the builder storage places blocks, when the player links it and fills it, and only with the blocks it holds; it builds only where the player may build. Only a block list and a size limit decide what the AI may propose as a structure.

## CS2: stats tracker and coach

The CS2 module reuses what your hub already collects, adds round-level detail from demos, and turns the numbers into a weekly coaching loop.

| Source | What it gives | How it is read |
| --- | --- | --- |
| Your tools hub | Steam login, FACEIT and Leetify links, Premier rating, live GSI | The hub's existing API and WebSocket, so nothing is collected twice |
| FACEIT Data API v4 | Match history, per-match stats, Elo and level | Server API key, polled after each match |
| Leetify Public API | Aim, utility, positioning and clutch ratings, compared with your rank | Public API, within its developer guidelines |
| Valve match history | Share codes for Premier and Competitive matches | `GetNextMatchSharingCode` with your match-history authentication code |
| Demos | Round-by-round kills, deaths, positions, utility and trades | demoparser2, run by the desktop agent to keep the load off the VPS: FACEIT's from Downloads (or FACEIT's Downloads API), Premier's from CS2's replays folder (6.2) |
| Game State Integration | Live map, mode, score and session length | The GSI config the hub and HUD already use |
| RE5 plugin | Retakes, duels and practice stats from your servers | Its database, read-only |

Built in 6.2, session 1 (2026-12-11): the desktop agent reads demos with demoparser2 (its Node binding) and sends the round events, never the demo: kills and deaths with positions and places, damage capped at the health left, grenades where they went off, flashes, the bomb and its site, trades (5 seconds), and every player's place every 5 seconds. FACEIT's demo links now need a separate Downloads API token that FACEIT gives on application, so the agent reads the demos the member downloads from the match room (Downloads), and the server hands out FACEIT's links itself once `FACEIT_DOWNLOADS_TOKEN` is set. Premier and Competitive demos come from CS2's replays folder after Download in the game's Watch tab. The server keeps one `Cs2Demo` per match with the member's line by rules (`@questline/cs2`: KAST, opening duels, trades, clutches, multi-kills, utility damage, enemies flashed); a Valve demo makes its own match. Session 2 builds the per-round tables and figures by map and side.

Built in 6.1 (2026-12-11): the hub is not used; Questline calls FACEIT and Leetify itself, every hour per member. Steam's match codes were left out (owner's choice): Premier matches show through Leetify, live, until 6.2 reads demos. Leetify's developer rules allow an 8-hour cache at most and no history built from its data, so its figures are shown live and never kept; trends come from FACEIT and demos.

Metrics:

- Per match: rating, ADR, K/D, headshot %, KAST, opening duels, trades, clutches, utility damage, flash assists.
- Split by map and side, and by position where demos give it.
- Trends over the last 10 and 30 matches; Premier rating and FACEIT Elo over time.
- Practice volume: minutes per drill type, from GSI and your servers.

### Weekly coaching loop

1. Compare: last week against Leetify's figures for your rank, and against your own previous month.
2. Focus: pick at most two areas, for example "opening duels on CT Ancient" or "utility damage".
3. Drill: attach drills to each focus: retakes.fr lineups for the maps you play, aim routines, prefire maps, retakes practice on your servers, and demo-review timestamps for the rounds that mattered.
4. Schedule: drills become planner blocks with a goal, for example "30 min: the 3 Mirage A smokes, 10 in a row".
5. Measure: after the next 10 matches, check whether the focus metric moved, then keep, change or drop the focus.

Optional `!coach` module (CounterStrikeSharp) for your own servers: drill modes (prefire routes, lineup practice from retakes.fr data, timed retakes), a "next drill" message in chat, and session stats sent to Questline.

Nothing reads game memory or injects code. On Valve and FACEIT matchmaking Questline uses only GSI, demos and the web APIs; the `!coach` module runs only on your own community servers.

## Future games and projects

A new game plugs in as an adapter: a manifest plus a knowledge pack, with no change to the engine. Projects such as code, learning or side work use the same graph, TODO table and planner.

```json
{
  "id": "terraria",
  "version": "0.1.0",
  "tracks": ["bosses", "items", "achievements"],
  "events": ["boss.defeated", "item.obtained", "achievement.unlocked"],
  "packs": ["terraria-progression@1"],
  "ingest": {
    "pollers": ["steam.achievements"],
    "fileWatchers": [],
    "ocrProfiles": [],
    "webhooks": ["questline-tmod"]
  },
  "rules": "rules/terraria.rules",
  "ui": { "views": ["checklist", "graph"] },
  "skill": "skills/terraria-guide.md"
}
```

| Adapter | Covers | Source |
| --- | --- | --- |
| Steam achievements | Any Steam game | `GetPlayerAchievements`, the game's achievement schema, and global unlock rates to rate difficulty |
| Wiki checklist | Collectibles, bosses, story steps | Gemini with search grounding drafts a knowledge pack; you review it before it goes live |
| Challenge runs | Pokémon challenges and similar | Your play.repause.fr tracker |
| Mod-based games | Terraria (tModLoader), Factorio, Stardew Valley (SMAPI) | A small mod per game, built like Questline Link |

### Projects

- You give a goal, such as "ship RE5-panel v2" or "learn Rust basics"; the AI breaks it into milestones and tasks with estimates.
- Evidence comes in on its own: commits and pull requests from GitHub, time per project from your Claude Code log collector, applications from Plonge.
- Remote-job hours are hard constraints in the planner, so game blocks never move them. Self-work sessions get goals per block, like games.

## AI walkthrough engine

The engine runs on your two subscriptions through their official command-line tools. It picks a model and an effort level per job, and the AI never writes state directly: it proposes, and the engine validates.

### Access

| Route | Used for | Notes |
| --- | --- | --- |
| Claude Pro through `claude -p` (Claude Code, headless) | Plans, walkthroughs, coaching, reviews | Runs on the VPS, signed in once with your Pro account, so runs count against your plan's limits. Never use `--bare`, which skips that login |
| Claude app, custom connector | Chat with your progress from phone or PC | The Questline MCP server, added under Customize → Connectors |
| Google AI Pro through Antigravity CLI `agy -p` | Research with search grounding, second opinions, pack drafts | Gemini CLI no longer serves AI Pro plans, so this is the route. It runs on the VPS if its sign-in works there, which phase 0 tests, and otherwise on your PC. Run it under a pseudo-terminal: a reported bug can hang headless runs without one |
| Gemini API key (optional) | Cheap vision for OCR fallback, grounded search | Billed separately, only if you want it |
| A friend's own access | Their jobs only | Their plan, through the runner in their desktop agent, or their API key in bare mode, which never reads a plan sign-in |

Your plans serve only your account: the VPS runner refuses any job that is not yours. Friends bring their own AI, as the Friends section describes.

```bash
claude -p "$(cat jobs/plan-day.md)" \
  --model opus --effort high \
  --output-format json --json-schema agents/schemas/day-plan.json \
  --mcp-config agents/mcp.json \
  --allowedTools "mcp__questline__*,WebSearch,WebFetch" \
  --permission-mode dontAsk --permission-prompts none
```

The validated result arrives in `structured_output`, and `--resume <session_id>` continues a walkthrough conversation. Check `--effort` against `claude --help` on your install; the `effortLevel` setting is the fallback.

Pin the Claude Code version and re-test before each upgrade. Its docs say `--bare` will become the default for `-p`, and bare mode never reads your plan's sign-in.

### Model routing

| Job | Model | Effort | Escalates to | In lean mode |
| --- | --- | --- | --- | --- |
| Quick add: plain words to a task, rule and estimate | Haiku 5.5 | low | You, when the rule is unclear | Same |
| Quick in-game answer (`/ql ask`) | Haiku 5.5 | low | Sonnet 5.5 at medium, when Haiku flags low confidence | Haiku only |
| `@ai` comment on a task | Sonnet 5.5 | low | Opus 5.5 at medium, on your request | Haiku 5.5 |
| Coach chat | Sonnet 5.5 | medium | Opus 5.5 at high, on your request | Haiku 5.5 |
| Session debrief | Haiku 5.5 | medium | None | Rules-only summary |
| Nightly day plan | Sonnet 5.5 | high | Opus 5.5, after you reject two plans in a row | Sonnet 5.5 at medium |
| Weekly review and strategy | Opus 5.5 | high | None | Sonnet 5.5 at high |
| Master walkthrough, for a new goal or a big change | Opus 5.5 | high; xhigh for a game's first route | None; it waits for your OK | Asks you: Sonnet 5.5 now, or Opus 5.5 after the reset |
| OCR fallback for camo screens | Gemini Flash, with your optional Gemini key | low | Haiku 5.5 at low, then you confirm unsure fields | Gemini only |
| Research: patch notes, guides, metas | Gemini through `agy` | medium | Sonnet 5.5 with WebSearch, on your request | Gemini only |
| Pack maintenance | Gemini drafts, Opus 5.5 verifies | medium | Your review | Waits for the reset |

Rules, gates, proposal validation, evolution-signal detection and `/ql where` use no AI at all. The daily work runs on Haiku and Sonnet; Opus is kept for the weekly strategy and for building routes, where its depth pays off.

Effort is one Questline setting from 1 to 4. It maps to Claude's low, medium, high and xhigh, and to Gemini's thinking level (low, medium, high). Opus 5.5 defaults to medium, so every job sets its effort explicitly. Your plan is Pro, so Fable 5.2 is never used: its requests can bill usage credits instead of plan limits, so every job pins its model.

### Quota governor

- Tracks usage against your plan's rolling 5-hour and weekly windows, from what each run reports. Pro has the smallest limits of the individual paid plans, so this matters from day one; budgets and modes are in Working within your Pro plan.
- When usage is tight, it serves interactive answers first, then tonight's plan, then debriefs, then research.
- Heavy jobs (master walkthrough, weekly review, pack maintenance) run at night.
- When Claude is out of headroom, jobs fall back to Gemini, then to rules-only mode, so nothing breaks.
- An "AI budget" widget shows what is left and what is queued.

### Agent workspace

```text
agents/
  CLAUDE.md     house rules: proposals only, cite pack IDs, respect locks
  mcp.json      the Questline MCP server
  skills/       plan-day, camo-strategist, atm-pathfinder, cs2-coach, weekly-review, pack-maintainer
  agents/       researcher, verifier
  schemas/      a JSON schema for every structured result
  jobs/         a prompt template per job
```

### MCP tools

| Kind | Tools |
| --- | --- |
| Read | `get_profile`, `get_progress`, `query_graph`, `list_tasks`, `get_schedule`, `get_sessions`, `get_metrics`, `search_pack`, `get_recipe_tree`, `get_history` |
| Write, as proposals | `propose_tasks`, `comment`, `set_block_goals`, `update_estimate`, `record_insight`, `ask_user` |
| Guards | Every call is scoped to the run's account; every reference must exist in a knowledge pack; locked fields are never touched; each run has a change budget; every write is tagged with its `ai_run` |

## Working within your Pro plan

Your Pro limits are shared by everything you do with Claude: chat, Claude Code, cloud sessions like the one that wrote this plan, and Questline's jobs. There are two windows, a 5-hour session and a week. On December 4 you were at 39% of the session and 55% of the week. Your own use comes first: Questline's AI takes a capped share of the week, slows down when you are ahead of pace, and asks you before anything costly. Friends' AI never counts here, since it runs on their own plan or key.

### Reading your usage

Questline gets the two numbers three ways, best first:

1. **Status line feed.** On Pro, Claude Code gives its status line `rate_limits.five_hour.used_percentage` and `rate_limits.seven_day.used_percentage`, each with a `resets_at` time, once a session has had its first reply. A small status-line script on your PC shows them as usual and also posts them to Questline, so each of your terminal sessions refreshes the numbers.
2. **Runner records.** The ledger logs each job's model, effort, turns, tokens and a cost estimate. Phase 0 checks whether `claude -p` reports rate-limit events, and with which fields; if it does, the runner records them too. A job that stops on a limit pauses the queue until the reset.
3. **Asking you.** When the last reading is more than 6 hours old and a job needs one, Questline asks you for the two numbers on Claude's usage page. That takes ten seconds and replaces a guess.

The rise between your last reading at night and your first in the morning is what the night jobs cost, since you aren't using Claude then. After two weeks, Questline knows roughly what each kind of job costs as a share of your week, and the estimates below become measured numbers. The "AI budget" widget shows both percentages, the current mode and what is queued.

### Weekly budget and modes

Starting shares, tuned after two weeks of measurements:

| Use | Share of your week |
| --- | --- |
| Scheduled jobs: nightly plan, weekly review, debriefs, pack checks | Up to 15% |
| Answers on demand: `/ql ask`, `@ai` comments, coach chat | Up to 5% |
| You: your own chat and the sessions that build Questline | The rest, at least 80% |

Questline compares the share of the week you have used with the share that has passed, and picks a mode:

| Mode | When | What runs |
| --- | --- | --- |
| Normal | Behind pace, or up to 5 points ahead | The routing table as written |
| Lean | 5 to 15 points ahead of pace | The routing table's "In lean mode" column |
| Claude paused | More than 15 points ahead, or 85% of the week used | No Claude jobs: Gemini takes research, OCR and answers on demand, and the planner packs your day without AI goals |

Rules, gates and tracking use no AI, so they work the same in every mode. If Gemini hits its own limits, its jobs fall back to rules too.

With your numbers: if your week resets in 4 days, 43% of it has passed, and 55% used puts you 12 points ahead, so Questline would run in Lean. If it resets in 2 days, 71% has passed and you are behind pace, so Normal.

The 5-hour window has two rules of its own:

- Night jobs start at 03:00, so the window they open has reset by 08:00.
- No job starts while the window is above 80%; answers on demand switch to their lean model instead.

### Right model, right effort

The routing table follows four rules:

- **Haiku 5.5** for frequent small jobs: turning your words into tasks, quick answers, debriefs.
- **Sonnet 5.5** for daily work: the day plan, comments and coaching.
- **Opus 5.5** for the weekly strategy and for building routes, where its depth pays off.
- **Gemini**, through `agy` or your optional key, for research, OCR fallback and pack drafts. It runs on your Google plan, which keeps that load off your Claude limits.

Effort follows the task: low for extraction and short answers, medium for explanations, high for planning, xhigh only for a game's first route, and max never. A job escalates at most one step, and only on the trigger in its row.

The same split applies when you build Questline in Claude Code:

| Build task | Model | Effort |
| --- | --- | --- |
| Design: architecture, a new module, a change to the data model | Opus 5.5 | high |
| A feature from a clear spec, including the schema already in this plan | Sonnet 5.5 | medium |
| Boilerplate, config, renames, tests that follow an example | Haiku 5.5 | low |
| A bug Sonnet failed to fix once | Opus 5.5 | high |
| Review at the end of a phase | Opus 5.5 | medium |
| Research: APIs, mod loaders, file formats | Gemini | medium |

### Your input saves usage

You said you are always available, so Questline asks rather than guesses:

- Any job can call `ask_user`. You get a notification with the question and its choices, and the job stops. Your answer resumes it with `--resume`: one short turn, instead of a full re-run after a wrong guess. With no answer by its deadline, the job takes the default it showed you.
- The master walkthrough, and any job estimated above about 3% of your week, shows its model, effort and estimate, then waits for your OK. You can approve it, take the cheaper option or move it after the reset. Until there are measurements, every Opus job asks.
- Escalations marked "on your request" in the routing table run only when you press the button.
- Build sessions stop at decision points, such as names, scope or a choice between two designs, and you run the in-game tests: the AI doesn't spend turns checking what only you can see.

### Building sessions on Pro

- Keep a `PROGRESS.md` in the repo: the build tasks, each with its status, model and what it cost. Take one task per session from it. A fresh session keeps the context small, and a long context makes every turn cost more.
- Check `/usage` or Claude's usage page before you start. Above 70% of the 5-hour window, pick a light task or wait for the reset.
- Do heavy work, like design and large refactors, early in a fresh week.
- Keep the repo's `CLAUDE.md` short and link to docs instead of pasting them in, since every session loads it.
- Run unattended night sessions only at or behind pace, always with `--max-turns` and `--max-budget-usd`.
- Write the week's % in `PROGRESS.md` before and after each session. After a few sessions you know what a task costs.

### This week

You have 45% of your week left. Questline's AI isn't running yet, so all of it goes to your own chat and to building.

- **Now:** set up the status-line script. Until Questline exists, it writes each reading to a local file, which becomes your first measurements.
- **If your week resets in more than 3 days:** build only the Phase 0 scaffold (monorepo, schema, sign-in through the hub) with Sonnet 5.5 at medium, in about one 5-hour window. The data model is already in this plan, so the schema is spec work, not design work. Leave the rest for after the reset.
- **If it resets in 3 days or less:** you are behind pace, so you can also build the VPS runner with its ledger and usage feed.

## Continuous walkthrough, autonomy and AI tracking

The walkthrough is never a finished document. Every event updates the route at once through rules, and the AI is called only when the route changes, a step is stuck, or a scheduled run is due. You choose how much the AI may do on its own, area by area.

&#91;embedded content: event loop · 5 steps, 1 decision\]

Most events never reach the AI: they move counters and re-order the route on the spot. Only a changed route, a stuck step or a scheduled run starts an AI job, and even then its proposal goes through the validator and your autonomy level first.

### Pathing, step by step

1. Build the graph from the knowledge packs: objectives, prerequisites, gates and unlocks.
2. Compute the frontier: every step you can work on now.
3. Cost each step: the pack's estimate times your measured pace for that kind of step.
4. Value each step: how far it moves your chosen goals, plus the steps it unlocks.
5. Order the route: best value per minute first, within dependencies and the planner's blocks.
6. Refine with the AI: grouping (one loadout for three camo challenges), tips, warnings and checkpoints.
7. Re-plan on triggers: a goal changes, a step is skipped or blocked twice, the game updates, or an estimate drifts by more than 30%.

### Autonomy levels

| Level | Name | What the AI may do |
| --- | --- | --- |
| L0 | Observe | Read and comment; nothing changes |
| L1 | Suggest | Proposals wait for your Accept or Reject; the default |
| L2 | Assist | Low-risk changes apply at once and can be reverted: estimates, goals inside blocks, new subtasks. The rest waits for you |
| L3 | Autopilot | Everything within its change budget applies, never locked items; you get a daily digest |

Levels are set per area: COD, ATMons, CS2, the planner and each project. Questline suggests promoting an area after two weeks at 80% acceptance or more.

### AI ledger

Every run is recorded as an `ai_run`: job, trigger, model, effort, input summary, tool calls, proposals, what you accepted or rejected, duration and usage. The dashboard shows acceptance per job, estimate accuracy, usage per accepted change, and the proposals you overrode, with your reasons.

### Evolution loop

| Signal | Detected from | Response |
| --- | --- | --- |
| Plateau | A metric flat for two weeks despite practice | New drills or a new focus, explained with the data |
| Acceleration | Pace well above the estimates | Goals pulled forward, targets raised |
| Fatigue | Shorter sessions, more skips, play late at night | Lighter blocks, more breaks, variety instead of grind |
| Drift | Time going to untracked games or tasks | A question about whether your goals changed, then a re-plan or a new goal |

Each response cites its evidence, and estimates are recalibrated weekly from your actual times.

### Where you interact

- The web "Now" card: the current step, with Done, Partial, Skip and Stuck.
- Chat in the web app, or in the Claude app through the connector.
- The Minecraft HUD and `/ql` commands, the overlay window for COD and CS2, and Discord check-ins.

## TODO table

One table holds every task from every game and project. The AI fills it, and you can edit, comment on, add or lock anything.

| Column | Content |
| --- | --- |
| Done | Checkbox; it ticks itself when the task's rule is met |
| Task | Short title; opens the detail panel |
| Game or project | COD MW4, ATMons, CS2, a project |
| Track | Camo, quests, aim, milestone |
| Type | Objective, grind, drill, milestone or chore |
| Status | Backlog, next, in progress, blocked, done or skipped |
| Priority | P1 to P4 |
| Estimate and actual | Minutes; the actual comes from recorded sessions |
| Progress | A bar from the rule, for example 23/30 headshots |
| Depends on | Other tasks or pack objectives |
| Scheduled | Its planner block, if any |
| Source | AI, you, a rule or an import |
| Lock | Fields the AI may never change |
| Rule | The auto-complete condition |
| Evidence | The event, screenshot or match that completed it |
| Comments | A thread between you and the AI |

Behaviours:

- Inline and bulk editing, with saved views: Today, This week, Per game, Blocked, AI proposals.
- Quick add in plain language: "gold on my last two SMGs this week" becomes a task with a rule and an estimate.
- AI changes arrive as diffs, with Accept and Reject per field.
- Write `@ai` in a comment to ask about a task; the answer arrives in the thread.
- Full history with revert, export to CSV and Markdown, and live sync across devices.

Rules are short expressions over tracked state:

```text
mw4.camo(weapon: "han86", camo: "gold").unlocked
mc.quest("<quest id>").completed
cs2.matches(source: "faceit", last: 10).avg(adr) >= 80
session(game: "cs2", kind: "aim").minutes(this_week) >= 120
```

Example rows:

| Task | Game or project | Status | Priority | Estimate | Progress | Source |
| --- | --- | --- | --- | --- | --- | --- |
| Gold on the last two SMGs | COD MW4 | In progress | P1 | 3 h | 1/2 | AI |
| Finish the first Cobblemon chapter | ATMons | Next | P2 | 2 h | 14/22 quests | Import |
| ADR 80+ over 10 FACEIT matches | CS2 | In progress | P2 | 10 matches | 76 average | You |
| 120 min of aim training this week | CS2 | In progress | P3 | 2 h | 45 min | AI |
| OCR profile for the new season's camo screen | Questline | Backlog | P3 | 1.5 h | Not started | You |

## Planning view

The planner turns your goals into days split into 30-minute blocks. It works around your availability, fixed events and work, and gives every block a concrete goal set by the AI.

| Input | Detail |
| --- | --- |
| Availability | A weekly template of free windows, with exceptions per day |
| Fixed events | ICS feeds you subscribe to, read-only |
| Work commitments | Remote-job hours and self-work sessions, as hard or soft constraints with weekly targets |
| Body | Sleep window, meals, and a break every 90 minutes |
| Energy profile | When you play best, learned from your results by time of day |
| Game constraints | Server restarts, season ends, double-XP weekends |
| Preferences | Maximum hours per game per day, variety, days off |

### How a day is built

1. Slots: the day becomes 30-minute slots, with unavailable and fixed slots blocked.
2. Hard demands: work hours, fixed events and deadlines such as a season end go in first.
3. Value fill: the free slots take the highest-value steps from each route, within your caps.
4. Local search: swaps that cut context switches and put demanding tasks in your best hours.
5. AI goal pass: the nightly job writes a concrete goal and a check-in question for each block.

During the day:

- A notification at the start of each block, with its goal.
- A check-in at the end, pre-filled from what the session recorded.
- If a block slips or overruns, the rest of the day re-packs; fixed items never move.

Example evening:

| Time | Block | Goal |
| --- | --- | --- |
| 18:00–19:00 | Remote job | Hard constraint, never moved |
| 19:00–19:30 | Dinner | Break |
| 19:30–20:30 | COD MW4 | Gold on the second SMG: 12 longshots left |
| 20:30–21:00 | CS2 training | The 3 Mirage A smokes from retakes.fr, 10 in a row |
| 21:00–22:00 | FACEIT | 2 matches, focus on opening duels on CT |
| 22:00–23:00 | ATMons | The next 4 quests of the current chapter |
| 23:00–23:30 | Wind down | Quick debrief; the nightly plan runs at 03:00 |

Views: Day is the block grid; Week shows the load per game and project against targets; Now shows the current block and its goal on any device.

Your plan as a calendar: Questline also publishes a private ICS feed of your blocks, so the plan shows up in any calendar app.

## In-game autonomy and safety

The walkthrough reaches into the games through companion pieces that stay inside each game's rules. They guide and record; they never play for you.

| Piece | What it does | Where it runs |
| --- | --- | --- |
| Desktop agent, a Retakes Tools module | GSI, screen OCR on demand, save and log watching, the overlay window, a local relay for the mod, demo parsing | Your Windows PC |
| Questline Link mod | Quest events, HUD, `/ql` commands, waypoints, recipe export | Minecraft client and your server |
| `!coach` module | Drill modes, next-drill messages, practice stats | Your CS2 community servers only |
| AI runner | Scheduled and event-driven jobs through `claude -p` and `agy -p` | The VPS for your jobs; friends' runners on their own PCs |

Safety rules per game:

| Game | Allowed | Never |
| --- | --- | --- |
| COD MW4 and Warzone (Ricochet anti-cheat) | Manual input, screen capture with OCR, a separate window or second screen | Memory reads, code injection, injected overlays, input automation, packet capture |
| CS2 (VAC, FACEIT anti-cheat) | GSI, demos, web APIs, plugins on your own servers | Memory reads, injection, macros, anything beyond GSI and demos on official or FACEIT servers |
| Minecraft | The mod, game files, commands | Playing for you; on other people's servers, anything their rules forbid |
| AI plans | Your jobs on your plans; friends' jobs on their own plan or key | Running jobs for other people on your subscription |

## Friends: accounts and their own AI

Friends can join, but your Claude Pro and Google AI Pro plans serve only you. Each friend brings their own AI, or uses Questline with rules only.

### Accounts and privacy

- Friends join by invite link and sign in through the hub's Steam login, like you.
- Every row carries its account, with Postgres row-level security as a backstop.
- Nothing is shared by default. Each person shares chosen items with chosen friends: availability, a goal, or one game's progress.
- Built in 7.7: friends come from invites and one-use friend links; a friend reads a share card (the figures of what you share, written by your own session) under row-level security, never your progress; a dot shows who has Questline open, unless they hide it.

### Their own AI

| Option | How it works | Who pays |
| --- | --- | --- |
| Their plan, on their PC | The runner in their desktop agent signs in to their own Claude Code or Antigravity CLI and takes only their jobs | Their subscription's limits |
| Their API key | Stored encrypted. Their Claude jobs run with `claude --bare`, which reads only an API key and never a plan sign-in | Their API bill, under a monthly cap they set |
| Their Claude app | They add the Questline connector to their own Claude account; OAuth limits it to their data | Their plan |
| Rules only | Routes, TODOs, gates and plans from the rules engine, with no AI | Nothing |

Two guards keep your plans yours. The VPS runner, signed in to your Pro plan, refuses any job whose account is not yours. Key jobs run in a separate runner with no plan sign-in at all, so a missing key fails instead of falling back to your plan.

### Playing together

- ATMons: progress per FTB team on your server, and shared goals for the team.
- Planner: "play together" blocks where friends' shared free time overlaps.
- COD and CS2: side-by-side progress, limited to what each friend shares.

This fits the existing phases: accounts and privacy in phase 0, friends' own AI in phase 5, playing together in phase 6.

Added on 2026-12-11 to Phase 7: 7.7 makes the friends system real (friends from invites, sharing per friend and per item through row-level security, presence, a redesigned friends page, friends' shared progress across the app), and 7.8 adds profile pages, renaming and a regrouped account settings page. Playing together stays 8.5, on top of 7.7.

## GTA 6: completion tracker

Added on 2026-12-08 as Phase 2. The goal is every completion the game has: the main story, missions per group and type, side activities, vehicles, animals, collectibles, properties and achievements. The list of categories and their items comes from sources checked when the pack is built (2.1), each with a confidence, as for MW4; the game's own screens are the authority.

Inputs are manual first, then screenshots and official APIs. Never game memory.

### Knowledge pack `gta6-completion` (built in task 2.1, 2026-12-08)

- **The 100% checklist**: the in-game list under Progress > Stats > 100% Completion, which opens once the story ends. 35 lines in 3 groups: Story and Tasks (12), Exploration and Activities (20), Discovery (3). Each line has its target, its total when known, and its weight; the weights add up to 100 (story 50, optional tasks 6, gang operations 3, nine lines at 2, the other 23 at 1). Most lines ask for part of a list, for example 100 of 125 Cocaine Flamingos.
- **The 55 trophies** (1 Platinum, 2 Gold, 6 Silver, 46 Bronze), the same on Xbox as achievements. Story trophies run in chapter order, and A Long Road waits for 100%. A trophy that shares a line's counter (Cunning Stunts: 250 of the 397 stunts) points at that line, so one counter feeds both.
- Itemised lists (each flamingo, the 277 vehicles, the 255 animals) are not in the pack: the owner's choice, so the pack holds what the guides agree on. A later pack version can add them.
- Sources: six post-launch checklist guides that agree on all 35 lines. Two of them leave out a total, and they disagree on the story's mission count (91 or 109), so the story line is simply "finish the story". The trophy list has one full source, and a second confirms the grade split and 5 trophies, so the trophies carry a lower confidence. Partial credit per line is assumed until the in-game figure confirms it.
- **Platforms**: PS5 and Xbox Series X|S since 2026-11-19, with no PC version announced, so the desktop agent cannot capture the game. The owner plays on PS5: 2.4 reads PS5 screenshots shared from the PlayStation App on the phone, or copied to a USB drive.

### Screenshot reading (built in task 2.4, 2026-12-08)

- The owner's iPhone saves screenshots from the PlayStation App to Photos; Read screenshots on `/gta6` picks them (or files from a USB drive on the PC, or dropped ones). iPhone web apps cannot be a share target, so there is no Share to Questline.
- Tesseract runs in the browser, served by Questline (no CDN); only the text and its positions are sent, and the server's parser (`packages/adapters/gta6/src/screen.ts`) decides what it means. Readings wait on `/gta6` for the player's ticks, as MW4's do on `/camos`.
- It reads the 100% Completion list, the Progress and Stats pages, and the trophy or achievements list. The real vehicle grids show no found or missing mark, and a gang's page counts one gang, so neither feeds a line; item-level tracking waits for item lists in the pack.
- Tuned on the owner's real screenshots (2026-12-08), kept as test fixtures: the real names end in Completed or Cleared, the story is a share, and the text is white on pink, so the reader greys by each pixel's lowest channel. Misread screens are fixed from "Copy what was read".
- Phone photos of the TV (2.4.2): the owner plays on a PS5 that is not theirs, so photos are the main input for them. The reader cuts the photo to the bright screen and keeps thin bright strokes (`apps/web/lib/prepare-screen.ts`); names read well, small values less so.
- Languages: English, and French for the page, the story, the overall figure and trophy marks. The other lines' French names wait for the owner's Progression à 100 % page, locked until the story is done; guessed names were not added.

## Settings and customisation

Added on 2026-12-08 as Phase 4. One place to change the experience without editing the server: appearance and start page, the games shown, time zone and formats, notifications, devices and tokens, and data export and delete. AI management covers providers and their sign-in status, the model and effort for each job, turning jobs off, budgets, limits and approvals, and the AI subscriptions with their limits and renewal dates. Settings are per account, and secrets are never shown back. Questline takes no payments.

## Roadmap

First usable version in week 4; every phase ends on a testable gate.

&#91;embedded content: roadmap · 7 phases with their gates\]

Each phase ships something you can use, and its gate is the test that proves it works before the next phase starts. P8 stays open as new games and projects arrive.

| Phase | Weeks | What gets built | Gate |
| --- | --- | --- | --- |
| P0 Foundations | 1–2 | Monorepo, sign-in linked to the hub, a schema scoped per account with invites, TODO table, live sync, MCP server and connector, AI runner on the VPS with the ledger and the usage feed, deployment | A task edited on your phone shows live on the PC, and a test AI run lands in the ledger |
| P1 COD tracker | 3–4 | The MW4 knowledge pack (37 weapons, ladder, gates), the camo grid, manual input and OCR through the desktop agent, the proposals screen, the camo strategist | Your real camo state is in Questline, checked by OCR, and the strategist plans your week of camo goals |
| P2 GTA 6 tracker | 5–6 | The GTA 6 knowledge pack (every completion category), the completion page, manual input, screenshot reading, the route to 100% | Your real GTA 6 progress is in Questline, every category is counted, and it lists what to do next |
| P3 Planner | 7–8 | Availability and ICS import, an ICS feed of your plan, the slot packer, the nightly AI goal pass, notifications, check-ins, the Now card | A full week is planned around your work and events, and check-ins re-pack the day |
| P4 Settings and customisation | 9 | The settings page, AI management, AI usage limits, subscriptions, general configuration | You change how the site looks and which AI does each job, with no server edit |
| P5 Minecraft | 10–15 | Quest-book import, the save watcher, the Questline Link mod, the ATMons pathfinder, French quest translations, a default walkthrough with its builds and machines, a walkthrough tailored to each player, 3D structures on the website and as ghosts in game | The quest book is imported, the mod is connected, the HUD shows the next 5 steps, and you follow a walkthrough tailored to your save with 3D builds you can place as ghosts in game |
| P6 CS2 | 16–17 | FACEIT, Leetify and Valve ingest, the demo pipeline, the metrics dashboard, the weekly coaching loop | Matches arrive on their own after each game, and the first weekly report names two focus areas |
| P7 Autonomy and evolution | 18–19 | Levels L2 and L3, evolution signals, weekly estimate recalibration, the ledger dashboard, friends' own AI (their plan on their PC, or their API key), Questline in the Claude app (MCP connector with OAuth) | One area runs at L2 for two weeks, evolution signals cite their evidence, and a friend's AI job runs on their own plan |
| P8 Adapter SDK and projects | 20 on | The manifest format, the Steam achievements adapter, wiki-checklist packs, projects with GitHub and collector evidence, playing together with friends | A new game is added from a manifest alone, and a project is tracked from GitHub evidence |
| P9 Stretch | Later | The `!coach` module, more game mods, voice check-ins, a mobile app | None: picked from what you use most |

### Phase 0 checklist

- [ ] Monorepo with pnpm and Turborepo, CI, and the secret scan
- [ ] Sign-in linked to the hub's Steam login; Questline stays its own app
- [ ] Prisma schema with every table scoped by account: users, invites, games, packs, objectives, tasks, events, sessions, plans, `ai_run`
- [ ] TODO table with inline edit, comments and history
- [ ] Live updates over Socket.IO
- [ ] MCP server for an AI client (adding it to the Claude app as a custom connector moved to P7, by the Phase 0 review)
- [ ] AI runner on the VPS, after a sign-in test for claude and agy there, with the ledger, the usage feed and the quota governor
- [ ] Deployment on the VPS with systemd and nginx

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| An anti-cheat (Ricochet, VAC) flags a tool | Account ban | Screen, file and API inputs only; no memory reads or injection; a separate window instead of an injected overlay. The safety rules double as a review checklist |
| Subscription terms or limits change | AI jobs stop or slow down | Official CLIs only, owner-only use, the quota governor, and a rules-only mode that always works |
| Antigravity CLI instability, renamed models | Gemini jobs fail | Run under a pseudo-terminal, read model names from `agy models` at start-up, fall back to Claude |
| Camo data is wrong or changes each season | Bad routes | Versioned packs, sources cross-checked, your corrections override the pack, a maintenance job each season |
| ATMons updates rename or move quests | Progress loses its links | Diff the quest book by ID on import, keep a mapping, flag orphaned tasks |
| FTB Quests fires duplicate events | Double counting | Listen server-side only, with an idempotency key per quest and team |
| `claude setup-token` returns 401 on some setups | Headless runs fail on the VPS | Test it in phase 0; if it fails, sign in over SSH instead, or run your jobs from your PC |
| Scope creep across many games | Nothing ships | Phase gates, one game per phase, adapters only after phase 5 |
| The AI over-plans | Plans you ignore | Change budgets, acceptance tracking, daily caps, a "lighter plan" button |
| A friend's job runs on your plan | Breaks your plan's terms | The VPS runner refuses jobs that are not yours; key jobs run in bare mode, in a runner with no plan sign-in |
| One friend sees another's data | Privacy breach | Row-level security, OAuth per person, sharing off by default |
| The VPS is overloaded; the Minecraft server already lags there | Slow pages, late jobs | AI runs are light network calls; OCR and demo parsing stay on PCs; Minecraft moves to its own machine, as you planned |
| Bare mode becomes the default for claude -p | Your jobs lose the plan sign-in | Pin the Claude Code version and re-test before each upgrade |
| Questline's jobs crowd out your own use | You hit the limit mid-week | A capped share of your week, modes that follow your pace, heavy jobs at night and only after your OK |

## Your answers

You answered these on December 4, 2026, and the plan above now follows your answers. The changes are listed at the end of this section.

- [ ] Is tools.evanhz.fr the same hub as tools.retakes.fr? Should Questline live inside it, or be its own Next.js app that signs in through it?

-> **They are the same hub, Questline should live outside of it but will be linked through**

- [ ] Where should AI jobs run: your PC, the VPS, or both?

-> **Depends of the usage but the VPS if not too hardware heavy**

- [ ] Do you play ATMons in single-player, or on your Minecraft server?

-> **On a server (will probably move it to another dedicated server though as the VPS lags)**

- [ ] Do you play COD on PC (Battle.net or Steam) or on console? It decides how camo screens are captured.

-> **PC STEAM**

- [ ] Two-way Google Calendar sync, or ICS feeds only?

-> **ICS FEEDS**

- [ ] Owner-only, or open to friends who bring their own AI?

-> **Open to friends**

- [ ] Does your Claude plan include Fable 5.2 without extra usage credits?

-> **Nope. It is a Pro sub**

- [ ] Which goal comes first: a camo milestone, an ATMons milestone, or a CS2 rating target?

-> **No preference, let's say camo**

### What changed in the plan

- Questline is its own app, signed in through the hub (Summary, Components).
- Your AI jobs run on the VPS, while OCR and demo parsing stay on your PC (Components, CS2, AI engine).
- Minecraft progress comes from a watcher and the mod on your server, so moving to a dedicated machine only means installing them there (Minecraft).
- Steam's own screenshot key now feeds the camo parser (COD).
- Calendar input is ICS only, and Questline publishes your plan as an ICS feed (Planning view).
- Friends can join with their own AI: a new section, Friends: accounts and their own AI, plus updates to phases 0, 5 and 6 (Roadmap).
- No Fable 5.2: the master walkthrough runs on Opus 5.5, and every job pins its model (AI engine).
- Your first goal is a camo milestone, which phase 1 already targets. The camo strategist picks the exact one once your current camo state is in.

### New questions

- [ ] What should the new repository be called, and should it be private? I suggest questline, private.
- [ ] Which friends will join first, and do they play on your ATMons server?

## Sources

Opened and read:

- [Claude help center: Claude Code and the Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540)
- [Claude Code docs: run Claude Code programmatically](https://code.claude.com/docs/en/headless)

Search results only. The network policy of this session blocked these sites, so verify them before relying on the details:

- [Call of Duty blog: MW4 progression and prestige at launch](https://www.callofduty.com/blog/2026/10/call-of-duty-modern-warfare-4-ready-for-launch-progression-prestige)
- [Call of Duty blog: MW4 multiplayer gameplay systems](https://www.callofduty.com/blog/2026/08/call-of-duty-modern-warfare-4-next-highlights-multiplayer-gameplay-systems)
- [codmunity.gg MW4 camo tracker](https://codmunity.gg/camo-tracker/mw4)
- [Destructoid: all camos in Modern Warfare 4](https://www.destructoid.com/all-camos-in-modern-warfare-4-weapon-camos-guide/)
- [CurseForge: All the Mons](https://www.curseforge.com/minecraft/modpacks/all-the-mons)
- [CurseForge: FTB Quests](https://www.curseforge.com/minecraft/mc-mods/ftb-quests-forge)
- [Leetify API developer guidelines](https://leetify.com/blog/leetify-api-developer-guidelines)
- [FACEIT Data API documentation](https://docs.faceit.com/docs/data-api/)
- [Valve Developer Community: access match history](https://developer.valvesoftware.com/wiki/Counter-Strike:_Global_Offensive_Access_Match_History)
- [Gemini CLI quota and pricing](https://www.geminicli.com/docs/resources/quota-and-pricing.md)
- [Gemini Code Assist FAQ](https://developers.google.com/gemini-code-assist/resources/faqs)
- [Antigravity CLI headless mode](https://antigravity.google/docs/cli/headless)
- [Antigravity CLI issue #76](https://github.com/google-antigravity/antigravity-cli/issues/76)
- [Claude help center: custom connectors with remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference)

Added with your answers, also from search results only: [Claude plans compared: Opus 5.5 and usage credits](https://tech-insider.org/claude-pro-vs-max-vs-ultra-plans-opus-5-5-api-credits-2026/) and [Claude model access by plan](https://www.ssdnodes.com/learn/claude-max-model-access-explained).
