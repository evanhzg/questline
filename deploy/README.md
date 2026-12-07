# Deploying Questline on a VPS

For Debian 13 or Ubuntu 24.04. The server may already host other sites: Questline adds only its own nginx file and uses ports 3800 and 3801. First run on a shared Debian 13 server in December 2026.

Every command below runs **as root on the server**, exactly as written. The only things you type yourself are your Questline address and your Steam ID, and the scripts check both. Each script stops with a plain message if something is wrong, and every script is safe to run again.

## Which part do you need?

| Your situation                                    | Go to                                         |
| ------------------------------------------------- | --------------------------------------------- |
| A new server with no Questline yet                | [First time](#first-time)                     |
| Questline is running and there is new code        | [Every update](#every-update)                 |
| Questline is running; turn on the AI runner, once | [AI runner](#ai-runner)                       |
| The AI runner works; add Gemini to spare Claude   | [Gemini](#gemini)                             |
| The site shows something else, or a step failed   | [Something went wrong](#something-went-wrong) |

If Questline already opens in your browser, the server is set up: **do not run the First time steps again**. Go to Every update.

## What runs where

| Part                      | How                        | Listens on                                       |
| ------------------------- | -------------------------- | ------------------------------------------------ |
| Web app and live updates  | `questline-web.service`    | `127.0.0.1:3800`                                 |
| MCP server for AI clients | `questline-mcp.service`    | `127.0.0.1:3801`                                 |
| AI runner                 | `questline-runner.service` | nothing: it calls `claude -p` and the MCP server |
| nginx                     | system package             | public 80 and 443, forwards to the two above     |
| PostgreSQL                | system package             | local only                                       |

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

The runner runs queued AI jobs with `claude -p` on your Claude Pro plan. It records each one in the ledger (`AiRun`) and asks the quota governor first. It runs as the unprivileged `questline` user, so Claude Code is installed and signed in for that user once. The root sign-in is not used. The `questline` user has no password and cannot log in: as root, you act as it with `sudo -u questline`.

Before you start: Questline is running, you have signed in once in the browser, and [Every update](#every-update) has run with code that includes the runner (`deploy/runner.sh` exists).

1. **Install Claude Code for `questline`**, on the version that was tested:
   ```bash
   sudo -u questline -H bash -c 'curl -fsSL https://claude.ai/install.sh | bash -s 2.1.337'
   ```
   It ends by saying where it installed `claude`: `/var/lib/questline/.local/bin/claude`.
2. **Sign it in with your Claude Pro account.** It prints a link: open it in your PC's browser, sign in, and paste the code it shows back into the terminal.
   ```bash
   sudo -u questline -H env DISABLE_AUTOUPDATER=1 /var/lib/questline/.local/bin/claude auth login --claudeai
   ```
   Check it. It must say you are logged in with your Claude account, on the Pro subscription:
   ```bash
   sudo -u questline -H /var/lib/questline/.local/bin/claude auth status --text
   ```
3. **Give the runner its token.** The script checks step 2, finds your account, creates the token and writes it to the env file:
   ```bash
   bash /opt/questline/deploy/runner-token.sh
   ```
4. **Your time zone**, so night jobs start at 03:00 your time. Skip this if the server already uses your time zone (`timedatectl` shows it).
   ```bash
   bash /opt/questline/deploy/set-env.sh TZ Europe/London   # ← your time zone
   ```
5. **Start it.** With the token set, `deploy.sh` also starts `questline-runner`:
   ```bash
   bash /opt/questline/deploy/deploy.sh
   ```
6. **Test it.** Queue the test job, wait 20 seconds, then look:
   ```bash
   bash /opt/questline/deploy/runner.sh enqueue ping
   bash /opt/questline/deploy/runner.sh status
   ```
   Under "Last runs", `ping` shows `OK`, with the week % before and after. The AI budget in the web header shows the mode and your usage. That is the phase 0 gate: a test AI run lands in the ledger.

Jobs that use Opus, or that are estimated above 3% of your week, wait for your OK. `runner.sh status` lists them, `runner.sh approve <runId>` lets one go, and `runner.sh cancel <runId>` drops it.

## Gemini

With Gemini set up, **every job runs on Gemini first**, on your Google AI Pro plan, so your Claude usage stays yours. Claude takes over only when a Gemini run fails. Gemini is then set aside for 6 hours if `agy` is not signed in, 1 hour if its quota ran out, or 15 minutes for any other error. Meanwhile the run, and any job that follows, goes to Claude under the usual quota rules. `runner.sh status` shows which provider ran each job.

Before you start: the [AI runner](#ai-runner) works (its test job ended `OK`), and `agy` is installed for root (`/root/.local/bin/agy --version` prints a version).

1. **Install `agy` for `questline`.** It is a single program, so copy root's:
   ```bash
   install -o questline -g questline -m 0755 /root/.local/bin/agy /var/lib/questline/.local/bin/agy
   sudo -u questline -H /var/lib/questline/.local/bin/agy --version
   ```
   The second command prints the version. `agy` updates itself from then on.
2. **Sign it in with the Google account that has AI Pro.** It prints a Google link: open it in your PC's browser, sign in, copy the code the page shows, paste it into the terminal and press Enter. You have 60 seconds after the link appears; if it times out, run the command again.
   ```bash
   sudo -u questline -H /var/lib/questline/.local/bin/agy usage
   ```
   Run the same command once more. It must now list your Gemini quota, with no link.
3. **Tell the runner where `agy` is:**
   ```bash
   bash /opt/questline/deploy/set-env.sh RUNNER_AGY_BIN /var/lib/questline/.local/bin/agy
   ```
4. **Restart the runner** and check that it picked Gemini:
   ```bash
   systemctl restart questline-runner
   journalctl -u questline-runner -n 5 --no-pager
   ```
   The log says `Gemini first, Claude when Gemini is set aside`.
5. **Test it.** Queue the test job, wait 30 seconds, then look:
   ```bash
   bash /opt/questline/deploy/runner.sh enqueue ping
   bash /opt/questline/deploy/runner.sh status
   ```
   Under "Last runs", `ping` shows `OK gemini`. If it shows `claude` instead, its note under "Queue", or `journalctl -u questline-runner -n 20 --no-pager`, says why Gemini was set aside. The usual cause is step 2.

To put Claude first again: `bash /opt/questline/deploy/set-env.sh RUNNER_PREFER claude`, then `systemctl restart questline-runner`. Set it back to `gemini` the same way.

On Gemini, jobs still follow two rules: the master walkthrough asks for your OK first, and heavy jobs run at night. Opus jobs do not ask on Gemini, since they do not use your Claude plan.

During each Gemini run, the runner edits three of `agy`'s files in `/var/lib/questline/.gemini`, and undoes the edits when the run ends, keeping anything else in them:

- `config/mcp_config.json`: the Questline server;
- `antigravity-cli/settings.json`: a grant for each tool the job uses;
- `config/hooks.json`: a gate that denies any other tool, including the shell and files.

Leave the `questline-gate` hook and the `mcp(questline/...)` grants to the runner.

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
- `questline-backup.timer` dumps the database every night to `/var/lib/questline-backup` and keeps about two weeks. The dumps stay on the same server, so copy them elsewhere to survive a disk failure. Restore with `pg_restore --clean --if-exists -d questline <file>`, run as `postgres`.
- Secrets live only in `/etc/questline/questline.env`. Change values there with `deploy/set-env.sh`, not by hand. Nothing here belongs in the repo.
