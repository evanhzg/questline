# Deploying Questline on a VPS

For Debian 13 or Ubuntu 24.04. The server may already host other sites: Questline adds only its own nginx file and uses ports 3800 and 3801. First run on a shared Debian 13 server in December 2026.

Every command below runs **as root on the server**, exactly as written. The only things you type yourself are your Questline address and your Steam ID, and the scripts check both. Each script stops with a plain message if something is wrong, and every script is safe to run again.

## Which part do you need?

| Your situation                                    | Go to                                             |
| ------------------------------------------------- | ------------------------------------------------- |
| A new server with no Questline yet                | [First time](#first-time)                         |
| Questline is running and there is new code        | [Every update](#every-update)                     |
| Questline is running; turn on the AI runner, once | [AI runner](#ai-runner)                           |
| The AI runner works; add Gemini to spare Claude   | [Gemini](#gemini)                                 |
| Keep a copy of the database on your PC            | [Backups](#backups)                               |
| Load or update the All the Mons quest book        | [Minecraft quest book](#minecraft-quest-book)     |
| Mark quests done from the Minecraft server        | [Minecraft save watcher](#minecraft-save-watcher) |
| `/ql` in game and a HUD, with the Link mod        | [Questline Link mod](#questline-link-mod)         |
| The site shows something else, or a step failed   | [Something went wrong](#something-went-wrong)     |

If Questline already opens in your browser, the server is set up: **do not run the First time steps again**. Go to Every update.

## What runs where

| Part                          | How                            | Listens on                                     |
| ----------------------------- | ------------------------------ | ---------------------------------------------- |
| Web app and live updates      | `questline-web.service`        | `127.0.0.1:3800`                               |
| MCP server for AI clients     | `questline-mcp.service`        | `127.0.0.1:3801`                               |
| AI runner                     | `questline-runner.service`     | nothing: it sends jobs to the AI executor      |
| AI executor (`claude`, `agy`) | `questline-ai.service`         | `/run/questline-ai/executor.sock`, runner only |
| Friends' API keys             | `questline-key-runner.service` | nothing: it runs friends' jobs on their key    |
| nginx                         | system package                 | public 80 and 443, forwards to the two above   |
| PostgreSQL                    | system package                 | local only                                     |

Only nginx is reachable from outside. Sign-in and `/mcp` have request limits in the nginx config.

## Two things to know first

- **Your Questline address** is a full name of its own, such as `questline.example.com`. It is never your main domain (`example.com`) or `www`: those belong to your other site. Use the same address everywhere: the DNS record, `nginx-site.sh` and `APP_URL`.
- **Your Steam ID** is the 17-digit number that starts with `7656119`. Your Steam profile URL shows it, or look it up on steamid.io.

## First time

1. **DNS.** At your domain registrar, add an `A` record for your Questline address pointing to the server's IP. Check it from the server; it must print the server's IP:
   ```bash
   getent hosts questline.example.com      # ← your Questline address
   ```
2. **Get the code.** The repo is private, so the server needs a GitHub deploy key or a token. Keep both out of the repo.
   ```bash
   git clone <the repo's SSH URL from GitHub's green Code button> /opt/questline
   ```
3. **Install what is missing and create the user, the database and the env file:**
   ```bash
   bash /opt/questline/deploy/bootstrap.sh
   ```
4. **Your Steam ID and your address** go into `/etc/questline/questline.env`:
   ```bash
   bash /opt/questline/deploy/set-env.sh OWNER_STEAM_ID 76561198000000000        # ← your Steam ID
   bash /opt/questline/deploy/set-env.sh APP_URL https://questline.example.com   # ← https:// + your address
   ```
5. **nginx and HTTPS.** One script writes Questline's own nginx file and gets the certificate for exactly this address. It refuses an address another site already uses, and it never edits another site's file. The first time, certbot asks for an email and the terms.
   ```bash
   bash /opt/questline/deploy/nginx-site.sh questline.example.com   # ← your address, nothing else
   ```
   Do not run `certbot` by hand for Questline: this script does it.
6. **Deploy.** It installs, migrates the database, adds the game list, builds and starts the services:
   ```bash
   bash /opt/questline/deploy/deploy.sh
   ```
7. **Turn on row-level security**, once:
   ```bash
   bash /opt/questline/deploy/app-role.sh
   ```
8. **Check.** Open `https://` plus your address plus `/login` in your browser and sign in with Steam. That creates your account as the owner.

## Every update

```bash
bash /opt/questline/deploy/deploy.sh
```

It pulls the latest `main`, installs, migrates, builds, then restarts. If any step fails, nothing is restarted and the running version stays up.

## AI runner

The runner runs queued AI jobs on your plans and records each one in the ledger (`AiRun`), asking the quota governor first. It is two services:

- `questline-runner`, user `questline`: picks the next job, the model and the provider, and records the result. It can reach the database, so it never runs the AI itself.
- `questline-ai`, user `questline-ai`: the AI executor. It runs `claude` (and `agy`, see [Gemini](#gemini)) for each job the runner sends over a local socket: one at a time, or up to five with [translation lanes](#minecraft-quest-book) (four lanes and one other job). That user holds the CLIs' sign-ins and nothing else: it cannot read `/etc/questline`, so the AI never sees a database password.

Neither user has a password or can log in. As root, you act as one with `sudo -u <user>`. The root sign-ins of `claude` and `agy` are not used.

Already set up before the AI user existed (`ls /var/lib/questline-ai` fails)? Go to [Move to the AI user](#move-to-the-ai-user) instead.

Before you start: Questline is running, you have signed in once in the browser, and [Every update](#every-update) has run with code that includes `deploy/ai-user.sh`.

1. **Create the AI user** and its executor service:
   ```bash
   bash /opt/questline/deploy/ai-user.sh
   ```
   It ends by saying Claude Code is not signed in yet. That is the next two steps.
2. **Install Claude Code for `questline-ai`**, on the version that was tested:
   ```bash
   sudo -u questline-ai -H bash -c 'curl -fsSL https://claude.ai/install.sh | bash -s 2.1.337'
   ```
   It ends by saying where it installed `claude`: `/var/lib/questline-ai/.local/bin/claude`.
3. **Sign it in with your Claude Pro account.** It prints a link: open it in your PC's browser, sign in, and paste the code it shows back into the terminal.
   ```bash
   sudo -u questline-ai -H env DISABLE_AUTOUPDATER=1 /var/lib/questline-ai/.local/bin/claude auth login --claudeai
   ```
   Check it. It must say you are logged in with your Claude account, on the Pro subscription:
   ```bash
   sudo -u questline-ai -H /var/lib/questline-ai/.local/bin/claude auth status --text
   ```
4. **Give the runner its token.** The script checks step 3, finds your account, creates the token and writes it to the env file:
   ```bash
   bash /opt/questline/deploy/runner-token.sh
   ```
5. **Your time zone**, so night jobs start at 03:00 your time. Skip this if the server already uses your time zone (`timedatectl` shows it).
   ```bash
   bash /opt/questline/deploy/set-env.sh TZ Europe/London   # ← your time zone
   ```
6. **Start it.** With the token set, `deploy.sh` also starts `questline-runner`:
   ```bash
   bash /opt/questline/deploy/deploy.sh
   ```
7. **Test it.** Queue the test job, wait 20 seconds, then look:
   ```bash
   bash /opt/questline/deploy/runner.sh enqueue ping
   bash /opt/questline/deploy/runner.sh status
   ```
   Under "Last runs", `ping` shows `OK`, with the week % before and after. The AI budget in the web header shows the mode and your usage.

Jobs that use Opus, or that are estimated above 3% of your week (or the stricter threshold set on `/settings` > AI usage), wait for your OK. Answer them on `/settings` > AI usage (approve, the cheaper route, after the weekly reset, or cancel), or here: `runner.sh status` lists them, `runner.sh approve <runId>` lets one go, and `runner.sh cancel <runId>` drops it.

### Move to the AI user

For a runner set up before 0.11.1, where `claude` and `agy` live in `/var/lib/questline`. Once, after the [Every update](#every-update) that brings `deploy/ai-user.sh`:

1. **Move them.**
   ```bash
   bash /opt/questline/deploy/ai-user.sh
   ```
   It stops the runner and creates `questline-ai`. It moves `claude`, `agy`, their versions and their sign-ins to `/var/lib/questline-ai`, so you do not sign in again. Then it starts the executor and the runner again. It ends with `Claude Code: signed in for questline-ai.`, `Gemini (agy): installed for questline-ai.` (if you had Gemini), `AI executor listening on /run/questline-ai/executor.sock; Gemini on`, and `AI runs in the AI executor at /run/questline-ai/executor.sock`.
2. **Test it.** Queue the test job, wait 30 seconds, then look:
   ```bash
   bash /opt/questline/deploy/runner.sh enqueue ping
   bash /opt/questline/deploy/runner.sh status
   ```
   `ping` shows `OK`, on `gemini` if you set Gemini up, otherwise on `claude`.

`RUNNER_AGY_BIN` in the env file is no longer used: the executor finds `agy` in its own home. To go back to one user: `bash /opt/questline/deploy/ai-user.sh --undo`.

## Friends' own AI

Your plans run your jobs only. A friend's AI is their own: rules only (the default), or their Anthropic API key, which a third service runs:

- `questline-key-runner`, user `questline-keys`: no AI plan is signed in for it. It runs Claude Code with `--bare` and the friend's key only, so a missing or refused key fails the run; it never falls back on a plan. Each run gets a home of its own, deleted afterwards. It reads the database with the restricted role (row-level security applies), never `DATABASE_URL`.
- A friend's key is sealed by the website with the key runner's public key: the website cannot read it back. Only the key runner opens it, for one run. Each run may spend at most what is left of the friend's monthly cap ($5 unless they set $1 to $100); at the cap, their jobs fail with the reason until next month.

Nothing to do by hand: once `questline-ai` exists, `deploy.sh` runs `deploy/key-runner.sh`, which creates the user, copies the AI executor's Claude Code (the tested version) to `/usr/local/lib/questline-keys`, and makes the key pair once: the public key goes to `questline.env` (`KEY_RUNNER_PUBLIC_KEY`), the private key to `/etc/questline/key-runner.env`, readable by root and `questline-keys` only. Do not copy or show that file. If it is lost, move the old one away, run `deploy.sh`, and friends save their key again.

A friend tests their key on `/settings` (Test my key). To see their runs as root: `journalctl -u questline-key-runner`. Any member can invite a friend from `/friends` (a link for one person, valid 7 days).

## Questline in the Claude app

Anyone with an account adds Questline to their own Claude app (web, desktop, phone) as a custom connector: Customize, Connectors, Add custom connector, with the address `https://<your Questline address>/mcp`. Claude finds how to sign in by itself, sends them to Questline's Steam sign-in and a consent screen, and from then on calls Questline's tools on their account only. Settings, Account lists connected apps, with Disconnect.

Nothing to set up on the server: the web app is the OAuth server (`/.well-known/oauth-authorization-server`, `/oauth/authorize`, `/oauth/token`), and nginx already sends those addresses to it and `/mcp` to the MCP server. Tokens last an hour and renew for 30 days while used; only their hashes are stored (`OAuthGrant`). Claude connects from Anthropic's addresses `160.79.104.0/21` and `153.61.208.0/20`: a firewall in front of nginx must let them through.

## Notifications

Block reminders (3.5) reach you three ways: a toast on any open page, Web Push, and ntfy. The toast and ntfy need nothing here. Web Push needs a pair of keys, made once:

```bash
cd /opt/questline && npx web-push generate-vapid-keys
bash deploy/set-env.sh VAPID_PUBLIC_KEY <the public key>
bash deploy/set-env.sh VAPID_PRIVATE_KEY <the private key>
```

Then `deploy.sh`. On `/settings` > Notifications, press Use this device on each phone or PC (on an iPhone, add Questline to the home screen first), and Add test quests to try it: the runner sends the notices, so `questline-runner` must be running. The keys stay in `/etc/questline/questline.env`, never in the repo.

## CS2

Each member's FACEIT matches (6.1) are read by the web server every hour, as that member. Two keys, each optional; without the FACEIT key, nothing is called:

```bash
bash deploy/set-env.sh FACEIT_API_KEY <server key from developers.faceit.com, an app's server-side API key>
bash deploy/set-env.sh LEETIFY_API_KEY <key from leetify.com/app/developer>
```

Then `deploy.sh`. The web log says `CS2 match check every 60 min`. Each member's FACEIT is found from their Steam ID on its own; Check now in Settings > Account looks at once. `CS2_POLL_MINUTES` changes the pace, `CS2_MEMBERS=owner` reads only the owner. Leetify's rules: no stored history, an 8-hour cache at most, its mark shown; Questline keeps its figures in memory for 6 hours.

Demos (6.2) are read by each member's desktop agent (`desktop/README.md`, CS2 demos), never by the server: only their round events come in (`POST /api/cs2/demos`, migration `0032_cs2_demos`). FACEIT gives demo links only to a token with its Downloads API scope, on application (fce.gg/downloads-api-application, about 30 days). Once you have one:

```bash
bash deploy/set-env.sh FACEIT_DOWNLOADS_TOKEN <the Downloads API token>
```

Then the agent fetches each member's FACEIT demos of the last 14 days on its own; until then members download them from the match room.

## Minecraft quest book

`/atmons` shows the All the Mons quest book (5.1). It is not in the repo: it is read from the pack's own files, `config/ftbquests/quests` (chapters, chapter groups and the English names in `lang/en_us.snbt`), and loaded into the database as `atmons-quests@<pack version>`. Files only: nothing reads the game while it runs. `deploy.sh` does not do it; run it once, then again after each pack update.

1. **Make the files readable by the `questline` user.** Point `--dir` at the Minecraft server's folder (or a copy of it): the script finds `config/ftbquests/quests` inside, and the pack version in `config/bcc-common.toml`. If the server's folder is not readable by `questline`, copy the two into a folder that is, keeping the `config/...` layout.
2. **Try it without writing anything** (`--dry-run`). It prints the chapters, quests, tasks by type and dependencies, and anything it could not place:
   ```bash
   set -a; . /etc/questline/questline.env; set +a
   sudo -u questline --preserve-env=DATABASE_URL bash -c 'cd /opt/questline && pnpm --filter @questline/minecraft quests:import --dir "/path/to/the/minecraft/server" --dry-run'   # ← your server's folder
   ```
   If it says the version is not in `bcc-common.toml`, add `--pack-version 1.2.3` (the version the launcher shows).
3. **Load it:** the same command without `--dry-run`. Running it again with the same version changes nothing that did not change.

Loading also writes the default walkthrough (5.6): the whole book as chapters and steps, built from the quest book by rules. To read it before the walkthrough page exists, write it to a file without touching the database:

```bash
pnpm --filter @questline/minecraft quests:walkthrough --dir "/path/to/the/minecraft/server" --md walkthrough.md
```

The AI's notes on it (tips, warnings, checkpoints, kept only when they pass the checks) are written by the runner while `RUNNER_WALKTHROUGH=1` is set in `/etc/questline/questline.env` (`bash deploy/set-env.sh RUNNER_WALKTHROUGH 1`, then restart `questline-runner`): a few steps of a chapter per run, routed like the other jobs (Sonnet at medium on Claude), waiting when the budget is lean. Progress shows in the runs list. The app role cannot write the walkthrough, so the runner writes the notes with `DATABASE_URL`.

The quest book in French (5.5) is translated by the runner while `RUNNER_TRANSLATE=fr` is set (`bash deploy/set-env.sh RUNNER_TRANSLATE fr`, then restart `questline-runner`): about 30 texts per run, Gemini first like the other jobs, waiting when the budget is lean. `/atmons` shows the progress.

To go faster, run batches side by side in lanes, each kept to one provider: `bash deploy/set-env.sh RUNNER_TRANSLATE_LANES gemini:2,claude:2`, then restart `questline-runner`. That is two lanes on Gemini and two on Claude, the most allowed (1 or 2 per provider; `gemini:2` alone is Gemini only). Unset, one batch runs at a time as before. Each lane has one batch at a time and no text is in two batches at once. A Gemini lane never moves to Claude: when Gemini is set aside, its lanes wait and the Claude lanes go on, and the other way round when Claude hits a plan limit. Claude lanes follow the governor like any job (Haiku at low, or the model set on `/settings`; they wait in lean or paused mode, above the 5-hour ceiling, and once Questline's scheduled share of the week is used, counting the Claude runs still going on). A failed run holds back its provider's lanes for 30 minutes. The runner's log names the lane of each run (`translate [gemini-1]`). Gemini lanes run two `agy` processes at once with the same setup (no tools); any other Gemini job waits for them to end.

After a pack update, load the new version the same way. It is added beside the old one and becomes the one `/atmons` shows; everyone's quests marked done move over by quest id. The script prints what changed (quests added, removed, changed) and how many marks stayed behind on removed quests. A TODO task tied to a removed quest gets a comment saying so and keeps pointing at the old version. Builds in the library (below) move over while their walkthrough step is still there.

### Builds library

`/atmons/builds` (5.8) lists farms, processing lines, auto-crafting, storage and power builds, each tied to the walkthrough step where it pays off, and the walkthrough shows them on those steps.

1. **Load the pack's items.** When `--dir` is the server's folder (with its `mods/` folder), the import above also reads every mod jar and the pack's `kubejs/` data: item names and one recipe per item, for the builds' checks and costs. It takes a minute or two and prints how many items it found; `--no-items` skips it. Without the mods, the builds are checked against the quest book's items only and show no costs. Files only, as for the quest book.
2. **Let the runner draft them:** `bash deploy/set-env.sh RUNNER_BUILDS 1`, then restart `questline-runner`. One walkthrough chapter per run, up to four builds each, routed like the other jobs (Sonnet at medium on Claude) and waiting when the budget is lean. Drafts that pass the checks (a real walkthrough step, only items the pack has) wait for you on `/atmons/builds`; the menu entry shows how many.
3. **Review them.** Tick the ones worth keeping and press Accept; the rest are turned down. The runner adds the accepted ones to the library at its next look (it writes shared game data with `DATABASE_URL`), with what the machines cost from the pack's recipe files. Your answers are written even while `RUNNER_BUILDS` is off.

### Tailored walkthrough

`/atmons/walkthrough` (5.10) opens on For you: the walkthrough in the order of your route (your goal and pace), without the steps you have done or set aside, each item to bring checked against what your linked player holds (Questline Link's inventory report, 5.9; tags need the recipe export). Default is the walkthrough as written. This part needs no AI and works for every account.

1. **Let the AI tailor it:** `bash deploy/set-env.sh RUNNER_TAILOR 1`, then restart `questline-runner`. The runner asks when your game moved since the last run (5 quests done, a new chapter or dimension, or what you hold of what the next steps ask for), at most once every 2 hours, routed like the other jobs (Sonnet at medium on Claude) and waiting when the budget is lean. It looks at your next 15 steps and may skip, move, add or note steps for you.
2. **Nothing to review.** Changes that pass the checks (steps it was shown, no quest moved before what it needs, only items the pack has, plain text, at most 12 a run) apply at once, marked as the AI's, while the pack is at autonomy L2 or up on `/settings` > AI autonomy (the default for Minecraft packs; below L2 no run is queued). Undo any of them under For you; a skipped step comes back with Show again. A skip only hides the step there: its quests stay on your route, in `/ql next` and in the quest book. Finished runs are applied even while `RUNNER_TAILOR` is off. Only the owner's account has AI changes, since the runner works for the owner only.

### Builds in 3D

Each library build has a page, `/atmons/builds/<key>` (5.11, "See it in 3D" or "Add a 3D model" on its card): the build in 3D, turned by dragging and zoomed with the wheel or a pinch, whole or layer by layer from the bottom up with each layer's new blocks counted, what to gather, and the written steps beside it. The format is in `docs/structure-format.md`.

1. **Run the migration** (`0023_structures`); every update does it.
2. **Load how the blocks look.** The quest book import (above) now also reads each block's look and texture from the same mod jars and the pack's `kubejs/assets`, into the database (a few MB). A server has no vanilla textures: copy the game's client jar for the pack's Minecraft version from a PC (`.minecraft/versions/1.21.1/1.21.1.jar`) to the server and add it, or a resource pack folder, with `--assets <path>` (any number of times; later ones win, then the mods). Without it, vanilla blocks show as plain colours. `--no-blocks` skips this. The textures are served to signed-in accounts only.

   ```bash
   set -a; . /etc/questline/questline.env; set +a
   sudo -u questline --preserve-env=DATABASE_URL bash -c 'cd /opt/questline && pnpm --filter @questline/minecraft quests:import --dir "/path/to/the/minecraft/server" --assets "/path/to/1.21.1.jar"'
   ```

   Both paths must be readable by `questline`. Running it again with the same version rewrites the looks and changes nothing else.

   Without the pack on the server (5.11.2), read the looks on a PC where the pack is installed, and load the file on the server:

   ```bash
   pnpm --filter @questline/minecraft blocks:import --dir "/path/to/the/instance" --assets "/path/to/1.21.1.jar" --out blocks.json.gz   # on the PC
   sudo -u questline --preserve-env=DATABASE_URL bash -c 'cd /opt/questline && pnpm --filter @questline/minecraft blocks:import --from /path/to/blocks.json.gz'   # on the server
   ```

   It loads into the pack the site shows, the version loaded last.

   Looks read before 5.11.6 have no shapes or joins: read them again, and the viewer draws pipes, fences and detailed blocks as they are in the game.

3. **Load the library's models and classics** (5.11.2), after the looks:
   ```bash
   sudo -u questline --preserve-env=DATABASE_URL bash -c 'cd /opt/questline && pnpm --filter @questline/minecraft library:import'
   ```
   It writes the classics (vanilla builds and a few Create farms) at the walkthrough step each fits, and a model for every build that has none from you: a real build from an open-source project where one fits (credited on the page), else one Questline draws from the build's parts. Your uploads and captures are never replaced. `--dry-run` shows what it would write. Run it again after a pack update or new accepted builds.
4. **Add a build's model** (owner only). Either upload a structure file on the build's page: save the build with a structure block in game (Save mode, then the file is in the world's `generated/minecraft/structures/` folder), up to 64 blocks a side and 1 MB. Or capture it in game with Questline Link 5.11.0 or later, as an operator: look at one corner block (or stand on it) and type `/ql capture pos1`, then the opposite corner with `/ql capture pos2`, then `/ql capture <build key>` (the key is in the page's address). The mod reads the blocks with the game's own API and sends them with the server's token; only the owner's server is taken.
5. **Wait for the runner's next look** (it needs no AI and runs whatever `RUNNER_*` says): it checks the structure again and publishes it for every account. Its log line starts with `structure for`. A newer model for the same build replaces the old one, and models follow their build to the next pack version.

### The AI's 3D models

For every build but a real one (from an open-source project) and your own upload or capture, the AI can draw one (5.12; the owner's choice, 5.15.1): builds with no model first, then those with their machines in a row, then the ones Questline drew. You review each one before anyone sees it.

1. **Turn it on:** `bash deploy/set-env.sh RUNNER_STRUCTURE 1`, then restart `questline-runner`. It needs the block looks (step 2 above): without them nothing is asked. The runner asks for one build at a time, in walkthrough order, builds with no model first, routed like the other jobs (Sonnet at medium on Claude) and waiting when the budget is lean.
2. **Checked first.** The AI writes shapes (boxes, shells, edges, lines, single blocks) that Questline turns into blocks. A drawing is turned down when a block is not one the pack's files have, is a creative or admin block (command, structure, barrier, jigsaw, spawner, bedrock, any mod's creative block), sets a property its blockstate does not use, leaves out one of the build's machines, or goes past 64 blocks a side or 32,768 blocks. A drawing turned down is asked again with the reason, up to three times a build; one the AI says it cannot draw is not asked again. Log lines start with `structure for` and `3D models:`.
3. **Your answer on the build's page.** `/atmons/builds` lists the models waiting (the menu's Builds count includes them); each build's page shows the AI's model in 3D with what it uses, Accept this model or Turn it down (with a reason if you like). An accepted model replaces a drawn row and is published at the runner's next look, even while `RUNNER_STRUCTURE` is off; your own upload or capture always wins over it, and `library:import` never replaces it. A build you turned down is not asked again.

## Minecraft save watcher

The watcher (5.2) reads the quest progress FTB Quests keeps in the world, `world/ftbquests/<team>.snbt`, and posts the quests a team completed to Questline, which marks them done on `/atmons`. Files only: nothing reads the game while it runs. It marks quests done and never undoes one, so a quest you ticked by hand stays ticked. Load the quest book first (above): a reported quest the book does not have is counted and ignored.

1. **Make a token.** On `/settings` > Devices and tokens, choose Minecraft server, name it (for example "ATMons server") and press Make token. Copy it once.
2. **Find your team.** On the machine that can read the server's files:
   ```bash
   pnpm --filter @questline/minecraft quests:watch --world "/path/to/the/minecraft/server" --list
   ```
   It prints each team's id, name and how many quests it completed. A player alone has a team named `Name#1a2b3c4d`; a party shares one team (`TEAM#...`). Progress is per team, so pick the one you play in.
3. **Try it once:**
   ```bash
   QUESTLINE_TOKEN=qld_... pnpm --filter @questline/minecraft quests:watch --world "/path/to/the/minecraft/server" --team <id or name> --url https://questline.example.com --once
   ```
   It prints how many quests were completed and how many were newly marked. The token is read from the environment, never the command line.
4. **Keep it running** (optional): `deploy/systemd/questline-quest-watcher.service` is a template, not installed by `deploy.sh`. It needs a user that can read the world's files, and an env file (`/etc/questline/quest-watcher.env`, mode 0600) with `QUESTLINE_TOKEN`, `QUESTLINE_URL`, `WATCH_WORLD` and `WATCH_TEAM`. It looks every 30 seconds and posts only when the completed list changed.

A friend who plays on the server gets their own token, on their own account, and their own `--team`.

## Questline Link mod

The mod (5.3, `mods/questline-link`, NeoForge 1.21.1, Java 21) goes on the Minecraft server; players may add it to their client for the HUD, but need not. It listens to FTB Quests' quest events and to advancements on the server, posts them to Questline with a Minecraft server token, and answers `/ql` in chat in each player's game language (English or French). It uses NeoForge's and FTB Quests' events only: nothing reads the game's memory and nothing is injected. With the mod running, the save watcher is not needed.

1. **Run the migration** (`0017_minecraft_link`): Every update does it.
2. **Get the jar** from the website, **Minecraft › Mod** (`/atmons/download`, 5.16.1): the GitHub Actions workflow "Mod release" publishes it as the release `mod-v<version>` a few minutes after a new mod version reaches main (run it by hand from the Actions tab if it was missed). Or build it on any machine with internet access (it fetches Java 21 and NeoForge the first time):
   ```bash
   cd mods/questline-link && ./gradlew build
   ```
   The jar is `build/libs/questline_link-<version>.jar`. Put it in the server's `mods/` folder, and in a player's own `mods/` folder for the HUD.
3. **Make a token**: on `/settings` > Devices and tokens, choose Minecraft server, as for the watcher (the same token works for both).
4. **Configure** after the first start: in the server's `world/serverconfig/questline_link-server.toml`, set `url` to your Questline address and `token` to the token, then restart. This file holds a secret: keep it out of a modpack and out of the repo. It is a SERVER config (owner's choice), and NeoForge may sync server configs to players who join: only let people you trust on the server, and make a new token if it was ever shared.
5. **Link each player**: on `/settings` > Minecraft players, press Make a code, then type `/ql link <code>` in game within 10 minutes. From then on the quests that player's FTB team completes are marked on that player's account (each friend links their own), and `/ql next`, `/ql done`, `/ql skip`, `/ql ask <question>` and `/ql where [item]` answer in chat. `/ql` alone lists them.

On each login the player's team's whole book is sent once, so quests finished while Questline was away are caught up. Answers to `/ql ask` come from the AI runner, which works for the owner only: a friend's questions wait on their account. On a client with the mod, H shows or hides the HUD (Controls > Questline Link).

### Your situation and the recipe export (5.9)

Run the migration (`0022_minecraft_situation`); every update does it. Then put the new jar (5.9.0 or later) on the server.

- **What is sent about a linked player:** their inventory (with armour, offhand and ender chest), the dimension and chunk they are in (never the exact position), Cobblemon's Pokédex (seen and caught) and the recipes in their recipe book. It goes at login, every 5 minutes when it changed, at once on a dimension change, and on `/ql sync`. It lands on the account the player linked, and shows on `/atmons` under In game, with advancements per mod. Unlinked players send nothing.
- **Who decides:** the server, with `shareInventory`, `shareDimension`, `sharePokedex` and `shareRecipes` in `questline_link-server.toml` (all on by default), and each player, with `/ql share` (shows each kind) and `/ql share <kind> off` (kept in `world/questline_link/share.json`). A kind turned off is cleared on Questline, not kept.
- **The recipe export:** at start (30 seconds in), the mod reads every recipe and item tag as the server loads them, after the pack's KubeJS scripts, and sends them when they changed since the last export (`exportRecipesOnChange`, on by default; the last one's digest is in `world/questline_link/export-fingerprint.txt`). An operator can send them any time with `/ql export`. Only a server token of the owner's account may send them. They go in gzip parts of up to 2,000 entries, so the proxy's 1 MB body limit is enough. Within a minute or so the runner writes them as the pack's recipe graph (`PackRecipe`, `PackTag`), gives each item the recipe the server really loads (the builds library then says "as the server loads it"), drops the recipes the scripts removed, and works the builds' costs out again. The runner's log line starts with `recipe export`.

### Ghosts in game (5.15)

Put the new jar (5.15.0 or later) on the server, and in each player's own `mods/` folder: ghosts are drawn by the mod on the player's game (a player without it is told so, and can still join).

- **Place one.** `/ql ghost` lists the builds with a 3D model for your current walkthrough step; click one, or type `/ql ghost <build key>` (the key is in the build page's address). It goes where you look, its corner on that block. Only you see it, and nothing collides with it.
- **Adjust it.** `/ql ghost turn` (or `turn left`), `/ql ghost here`, `/ql ghost move <x> <y> <z>`, `/ql ghost hide`, `show`, `remove`. Or hold a compass and type `/ql remote`: right-click a block to move the ghost there, right-click the air to hide or show it, sneak + right-click the air to turn it, sneak + left-click to remove it.
- **It goes by itself** once every block is in place, and you are told. Ghosts are kept in `world/questline_link/ghosts.json` across restarts.
- **The builder storage.** With the remote, sneak + right-click a chest, barrel or other storage within 16 blocks of the ghost (or look at it and type `/ql ghost link`). It says what it still needs; once it holds everything, it builds the ghost bottom first, 10 blocks a second, using what it holds. It builds only while you are online, only on air or grass, snow and water, and only where you may build (spawn protection, claims). `/ql ghost unlink` stops it.
- **From the website (5.16.0 or later).** In the walkthrough, a step's build has a **Ghost in game** button: within 10 seconds the ghost appears where your linked player looks (or at your next login, for a day). The server's jar must be 5.16.0 or later.
- **Game tests.** `cd mods/questline-link && ./gradlew runGameTestServer` runs the builder on a real server (it downloads NeoForge's run files the first time); they are never in the jar.

## Gemini

With Gemini set up, **every job runs on Gemini first**, on your Google AI Pro plan, so your Claude usage stays yours. Claude takes over only when a Gemini run fails. Gemini is then set aside for 6 hours if `agy` is not signed in, 1 hour if its quota ran out, or 15 minutes for any other error. Meanwhile the run, and any job that follows, goes to Claude under the usual quota rules. `runner.sh status` shows which provider ran each job.

Before you start: the [AI runner](#ai-runner) works (its test job ended `OK`), and `agy` is installed for root (`/root/.local/bin/agy --version` prints a version).

1. **Install `agy` for `questline-ai`.** It is a single program, so copy root's:
   ```bash
   install -o questline-ai -g questline-ai -m 0755 /root/.local/bin/agy /var/lib/questline-ai/.local/bin/agy
   sudo -u questline-ai -H /var/lib/questline-ai/.local/bin/agy --version
   ```
   The second command prints the version. `agy` updates itself from then on.
2. **Sign it in with the Google account that has AI Pro.** It prints a Google link: open it in your PC's browser, sign in, copy the code the page shows, paste it into the terminal and press Enter. You have 60 seconds after the link appears; if it times out, run the command again.
   ```bash
   sudo -u questline-ai -H /var/lib/questline-ai/.local/bin/agy usage
   ```
   Run the same command once more. It must now list your Gemini quota, with no link.
3. **Restart the executor**, so it finds `agy`, and check it:
   ```bash
   systemctl restart questline-ai
   journalctl -u questline-ai -n 1 --no-pager -o cat
   ```
   The log says `Gemini on`. The runner notices within 10 seconds.
4. **Test it.** Queue the test job, wait 30 seconds, then look:
   ```bash
   bash /opt/questline/deploy/runner.sh enqueue ping
   bash /opt/questline/deploy/runner.sh status
   ```
   Under "Last runs", `ping` shows `OK gemini`. If it shows `claude` instead, `journalctl -u questline-runner -n 20 --no-pager` says why Gemini was set aside. The usual cause is step 2.

To put Claude first again: `bash /opt/questline/deploy/set-env.sh RUNNER_PREFER claude`, then `systemctl restart questline-runner`. Set it back to `gemini` the same way.

On Gemini, jobs still follow two rules: the master walkthrough asks for your OK first, and heavy jobs run at night. Opus jobs do not ask on Gemini, since they do not use your Claude plan.

During each Gemini run, the executor edits three of `agy`'s files in `/var/lib/questline-ai/.gemini`, and undoes the edits when the run ends, keeping anything else in them:

- `config/mcp_config.json`: the Questline server;
- `antigravity-cli/settings.json`: a grant for each tool the job uses;
- `config/hooks.json`: a gate that denies any other tool, including the shell and files.

Leave the `questline-gate` hook and the `mcp(questline/...)` grants to the executor. With [translation lanes](#minecraft-quest-book), two Gemini runs may share these edits: the first sets them up, the last undoes them, and the gate stays while either runs.

## Backups

The server dumps the database every night at 03:30 to `/var/lib/questline-backup` and keeps two weeks. Your PC keeps a second copy, so the data survives losing the server. Your PC fetches the dumps; the server never sends anything out.

Run this on your PC, in your Questline checkout, with the SSH name you use for the server (an alias from `~/.ssh/config`, or `root@<address>`):

```bash
bash deploy/pull-backups.sh <ssh-host>
```

It copies new dumps to `~/questline-backups`, or to a folder given as a second argument. It skips dumps it already has, deletes local ones older than 60 days, and prints the newest. Run it now once to check.

**Every day, on Windows:** open Task Scheduler and choose _Create Basic Task_. Name it `Questline backups`, set it to _Daily_ at a time your PC is usually on, and choose _Start a program_. Program: `wsl.exe`. Arguments: `-e bash -lc "bash <checkout>/deploy/pull-backups.sh <ssh-host>"`, where `<checkout>` is the checkout's path inside WSL. Your SSH key must work without typing a passphrase, or the task fails. A missed day is fine: the next run copies everything it lacks.

To restore a dump from your PC: copy it to the server (`scp questline-<date>.dump <ssh-host>:/tmp/`), then follow "Restoring a dump" under Things to know.

## Check it works

```bash
systemctl is-active questline-web questline-mcp questline-runner   # each line says "active"
curl -fsS http://127.0.0.1:3801/healthz                            # prints {"ok":true}
bash /opt/questline/deploy/runner.sh status                         # mode, usage, queue, last runs
```

Logs: `journalctl -u questline-web -f`, `journalctl -u questline-mcp -f`, `journalctl -u questline-runner -f`.

## Something went wrong

- **Your address shows another site, a hosting panel or a certificate warning.** Questline's nginx file is missing or wrong. Run the nginx step again with your address. It saves the previous file under `/root/nginx-backup-<date>` first:
  ```bash
  bash /opt/questline/deploy/nginx-site.sh questline.example.com   # ← your address
  ```
- **certbot was run by hand with the wrong name.** List the certificates, then check which files use the wrong one:
  ```bash
  certbot certificates
  grep -Rl "<wrong certificate name>" /etc/nginx/
  ```
  If another site's file now points at it, put that file's `ssl_certificate` lines back to that site's own certificate, then `nginx -t && systemctl reload nginx`. Once `grep` prints nothing, `certbot delete --cert-name <wrong certificate name>` removes it.
- **A script stops with a message.** Do what the message says, then run the same script again.
- **The runner does nothing.** `bash /opt/questline/deploy/runner.sh status` shows why each queued job waits, and `journalctl -u questline-runner -n 50` shows errors.

## Things to know

- Row-level security covers `questline_app` only. `questline` owns the tables and bypasses it, for migrations and seeds. It is a backstop against a query that forgets its account filter, not against someone who has taken over the server process.
- Restoring a dump onto a new server needs the `questline_app` role first, or the grants in the dump fail: `sudo -u postgres createuser questline_app`, restore, then run `app-role.sh`.
- The web app listens on `127.0.0.1` by default (`HOST`). Do not set `HOST=0.0.0.0` behind nginx.
- Redis is not used yet, so live updates work within the single web process only. That is fine for one server.
- `questline-backup.timer` dumps the database every night to `/var/lib/questline-backup` and keeps about two weeks; your PC keeps its own copy (see [Backups](#backups)). Restoring a dump: `sudo -u postgres pg_restore --clean --if-exists -d questline <file>`.
- Secrets live only in `/etc/questline/questline.env`. Change values there with `deploy/set-env.sh`, not by hand. Nothing here belongs in the repo.
