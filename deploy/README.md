# Deploying Questline on a VPS

Files for task 0.10. They assume Debian 13 or Ubuntu 24.04. The server may already host other sites: Questline adds its own nginx file and uses ports 3800 and 3801. Check that both are free first (`ss -tln`).

First run on a shared Debian 13 server in December 2026.

## What runs where

| Part                      | How                     | Listens on                                   |
| ------------------------- | ----------------------- | -------------------------------------------- |
| Web app and live updates  | `questline-web.service` | `127.0.0.1:3800`                             |
| MCP server for AI clients | `questline-mcp.service` | `127.0.0.1:3801`                             |
| nginx                     | system package          | public 80 and 443, forwards to the two above |
| PostgreSQL                | system package          | local only                                   |

Only nginx is reachable from outside. Sign-in and `/mcp` have request limits in the nginx config.

## First time

1. **Point a domain at the server** (an `A` record). Steam sign-in and TLS need a real name.
2. **Get the code.** As root: `git clone <your repo URL> /opt/questline`, then `chown -R questline:questline /opt/questline` after step 3 creates the user. (The repo is private: use a deploy key or a token, and keep it out of the repo.)
3. **Run `bash /opt/questline/deploy/bootstrap.sh`.** It installs whatever is missing of nginx, PostgreSQL, Node 22 and pnpm, creates the `questline` user, the database and `/etc/questline/questline.env` with a generated database password and session secret.
4. **Edit `/etc/questline/questline.env`.** Set `OWNER_STEAM_ID` (your 17-digit Steam ID) and `APP_URL` (`https://your.domain`).
5. **Install the nginx file.**
   ```bash
   sed 's/questline.example.com/your.domain/' /opt/questline/deploy/nginx/questline.conf > /etc/nginx/sites-available/questline
   ln -s /etc/nginx/sites-available/questline /etc/nginx/sites-enabled/questline
   nginx -t && systemctl reload nginx
   ```
6. **TLS.** `certbot --nginx -d your.domain`. It adds the HTTPS block and the redirect.
7. **Deploy.** `bash /opt/questline/deploy/deploy.sh`. It installs, migrates the database, adds the game list, builds and starts both services.
8. **Turn on row-level security.** `bash /opt/questline/deploy/app-role.sh`, once. It creates the `questline_app` role, adds `APP_DATABASE_URL` to the env file and restarts both services.

## Every update

`bash /opt/questline/deploy/deploy.sh`. It stops before restarting if install, migration or build fails.

## Check it works

- `systemctl status questline-web questline-mcp`
- `curl -fsS http://127.0.0.1:3801/healthz` (use your `MCP_PORT` if you changed it) prints `{"ok":true}`
- `https://your.domain/login` opens the sign-in page.
- Logs: `journalctl -u questline-web -f` and `journalctl -u questline-mcp -f`

## Things to know

- Row-level security covers `questline_app` only. `questline` owns the tables and bypasses it, for migrations and seeds. It is a backstop against a query that forgets its account filter, not against someone who has taken over the server process.
- Restoring a dump onto a new server needs the `questline_app` role first, or the grants in the dump fail: `sudo -u postgres createuser questline_app`, restore, then run `app-role.sh`.
- The web app listens on `127.0.0.1` by default (`HOST`). Do not set `HOST=0.0.0.0` behind nginx.
- Redis is not used yet, so live updates work within the single web process only. That is fine for one server.
- `questline-backup.timer` dumps the database every night to `/var/lib/questline-backup` and keeps about two weeks. The dumps stay on the same server, so copy them elsewhere to survive a disk failure. Restore with `pg_restore --clean --if-exists -d questline <file>`, run as `postgres`.
- Secrets live only in `/etc/questline/questline.env`. Nothing here belongs in the repo.
