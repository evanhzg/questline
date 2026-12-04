# Deploying Questline on a VPS

Files for task 0.10. They assume a plain Debian 13 or Ubuntu 24.04 server with nothing else on ports 80 and 443. A game-panel image is not a good base: it usually takes those ports for itself.

Not run on a real server yet. What was checked: the units' start command, nginx routing and rate limits against the real services, the shell scripts with `shellcheck`. Run it once and fix what the first real run shows.

## What runs where

| Part                      | How                     | Listens on                                   |
| ------------------------- | ----------------------- | -------------------------------------------- |
| Web app and live updates  | `questline-web.service` | `127.0.0.1:3000`                             |
| MCP server for AI clients | `questline-mcp.service` | `127.0.0.1:3200`                             |
| nginx                     | system package          | public 80 and 443, forwards to the two above |
| PostgreSQL                | system package          | local only                                   |

Only nginx is reachable from outside. Sign-in and `/mcp` have request limits in the nginx config.

## First time

1. **Keep SSH reachable.** Before any firewall change, confirm you can log in, and note the SSH port (`sudo ss -tlnp | grep sshd`).
2. **Point a domain at the server** (an `A` record). Steam sign-in and TLS need a real name.
3. **Get the code.** As root: `git clone <your repo URL> /opt/questline`, then `chown -R questline:questline /opt/questline` after step 4 creates the user. (The repo is private: use a deploy key or a token, and keep it out of the repo.)
4. **Run `bash /opt/questline/deploy/bootstrap.sh`.** It installs nginx, PostgreSQL, Node 22 and pnpm, creates the `questline` user, the database and `/etc/questline/questline.env` with a generated database password and session secret.
5. **Edit `/etc/questline/questline.env`.** Set `OWNER_STEAM_ID` (your 17-digit Steam ID) and `APP_URL` (`https://your.domain`).
6. **Install the nginx file.**
   ```bash
   sed 's/questline.example.com/your.domain/' /opt/questline/deploy/nginx/questline.conf > /etc/nginx/sites-available/questline
   ln -s /etc/nginx/sites-available/questline /etc/nginx/sites-enabled/questline
   rm -f /etc/nginx/sites-enabled/default
   nginx -t && systemctl reload nginx
   ```
7. **Firewall.** Allow SSH first, then web, then turn it on. Use your real SSH port if it is not 22.
   ```bash
   ufw allow 22/tcp
   ufw allow 80/tcp
   ufw allow 443/tcp
   ufw enable
   ```
8. **TLS.** `certbot --nginx -d your.domain`. It adds the HTTPS block and the redirect.
9. **Deploy.** `bash /opt/questline/deploy/deploy.sh`. It installs, migrates the database, builds and starts both services.

## Every update

`bash /opt/questline/deploy/deploy.sh`. It stops before restarting if install, migration or build fails.

## Check it works

- `systemctl status questline-web questline-mcp`
- `curl -fsS http://127.0.0.1:3200/healthz` (use your `MCP_PORT` if you changed it) prints `{"ok":true}`
- `https://your.domain/login` opens the sign-in page.
- Logs: `journalctl -u questline-web -f` and `journalctl -u questline-mcp -f`

## Things to know

- The web app listens on `127.0.0.1` by default (`HOST`). Do not set `HOST=0.0.0.0` behind nginx.
- Redis is not used yet, so live updates work within the single web process only. That is fine for one server.
- Back up the database: `sudo -u postgres pg_dump questline > questline.sql`. Automating it is not part of this task.
- Secrets live only in `/etc/questline/questline.env`. Nothing here belongs in the repo.
