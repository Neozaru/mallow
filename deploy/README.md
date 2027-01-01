# Deploy (staging + prod)

```
merge on main ─► docker-build.yml ─► ghcr.io/neozaru/mallow:staging + :sha-<short>
                                              │ Watchtower polls (1 min)
                                              ▼
                                   mallow-staging :3001 ─► https://staging.mallow.money (basic auth)

Actions ▸ "Promote staging to prod" ─► :staging digest retagged :prod (+ :latest), no rebuild
                                              │ Watchtower
                                              ▼
                                   mallow-prod :3000 ─► https://mallow.money
```

GitHub never connects to the server: the server pulls from GHCR. Rollback = run *Promote staging to prod*
with `tag: sha-<short>` of a previous build.

Assumptions: Apache on the host + certbot (`--apache` plugin), Docker ≥ 25 (API ≥ 1.43). Server files live
in `/opt/mallow`. All commands as a sudoer.

## 1. Staging (prod untouched)

Needs one merge on main with the new `docker-build.yml`, so that `:staging` exists.

```bash
# 0. Check what is there
docker version --format '{{.Server.Version}}'; apache2 -v; sudo ls /etc/letsencrypt/live/
sudo docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
sudo ss -ltnp | grep -E ':300[01]\b'                    # 3001 must be free

# 1. GHCR login: MANDATORY before compose up (the package is private).
#    Without /root/.docker/config.json, the Watchtower bind mount creates it as a DIRECTORY.
#    Classic PAT with read:packages only.
read -rs GHCR_PAT && echo "$GHCR_PAT" | sudo docker login ghcr.io -u Neozaru --password-stdin; unset GHCR_PAT
sudo test -f /root/.docker/config.json && sudo grep -q ghcr.io /root/.docker/config.json && echo OK || echo "STOP: no ghcr login"

# 2. Files
sudo mkdir -p /opt/mallow && cd /opt/mallow
sudo curl -fsSLO https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/compose.yaml
sudo cp /PATH/TO/CURRENT/.env.local staging.env      # current prod env as a base
echo 'TRUST_PROXY=1' | sudo tee -a staging.env       # Apache mod_proxy appends X-Forwarded-For
sudo chmod 600 staging.env
# Database passwords: compose.yaml needs both files. Then add DATABASE_URL to staging.env (section 4, step 3).
sudo bash -c 'umask 077; for e in staging prod; do [ -f db-$e.env ] || printf "POSTGRES_USER=mallow_$e\nPOSTGRES_DB=mallow_$e\nPOSTGRES_PASSWORD=%s\n" "$(openssl rand -hex 24)" > db-$e.env; done'

# 3. Start staging, its database + watchtower (prod is behind the "prod" profile, not started)
sudo docker compose pull && sudo docker compose up -d
sudo docker compose ps
curl -sI http://127.0.0.1:3001/ | head -1

# 4. Apache: modules + basic auth password
sudo apt-get install -y apache2-utils                 # htpasswd
sudo htpasswd -B -c /etc/apache2/.htpasswd-mallow-staging neozaru
sudo chown root:www-data /etc/apache2/.htpasswd-mallow-staging && sudo chmod 640 /etc/apache2/.htpasswd-mallow-staging
sudo a2enmod proxy proxy_http headers auth_basic

# 4a. Fresh server: install the vhost from the repo
sudo curl -fsSL -o /etc/apache2/sites-available/mallow-staging.conf \
  https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/mallow-staging.conf
sudo a2ensite mallow-staging
sudo apachectl configtest && sudo systemctl reload apache2

# 4b. Vhost + cert already exist (Neozaru's server): add to BOTH the :80 vhost and its -le-ssl twin,
#     inside <VirtualHost>, the Header line and the two <Location> blocks of deploy/mallow-staging.conf
#     (plus `ProxyPass /.well-known/acme-challenge/ !` BEFORE the `ProxyPass /` line). Then:
grep -l staging.mallow.money /etc/apache2/sites-enabled/*   # the two files to edit
sudo apachectl configtest && sudo systemctl reload apache2

# 5. HTTPS (fresh server only; separate cert, mallow.money cert untouched)
sudo certbot --apache -d staging.mallow.money --redirect

# 6. Check
curl -sI https://staging.mallow.money/ | head -1               # 401
curl -sI -u neozaru https://staging.mallow.money/dashboard | head -1  # 200
curl -sI -u neozaru https://staging.mallow.money/ | grep -i x-robots-tag
sudo certbot renew --dry-run --cert-name staging.mallow.money   # acme path still reachable with auth on
sudo docker logs -f mallow-watchtower                           # next merge → "Found new ... image"
```

## 2. Prod cutover (only after staging is validated)

```bash
# 1. GitHub ▸ Actions ▸ "Promote staging to prod" ▸ Run workflow   (creates :prod)

# 2. Server
cd /opt/mallow
sudo cp staging.env prod.env && sudo chmod 600 prod.env          # then edit if prod differs
sudo docker ps --filter publish=3000                              # legacy prod container name
sudo docker stop <LEGACY_CONTAINER>                               # frees :3000 (keep it for rollback)
sudo docker compose --profile prod up -d
curl -sI http://127.0.0.1:3000/ | head -1
grep -rn ProxyPass /etc/apache2/sites-enabled/                    # mallow.money must point at 127.0.0.1:3000 / localhost:3000

# Rollback to legacy: sudo docker compose --profile prod stop prod && sudo docker start <LEGACY_CONTAINER>
# Once happy:         sudo docker rm <LEGACY_CONTAINER>
```

From then on, `prod` must stay in the profile list: use `sudo docker compose --profile prod up -d`
(or `COMPOSE_PROFILES=prod` in `/opt/mallow/.env`).

## 3. PR previews

```
push on a PR ─► pr-preview.yml ─► ghcr.io/neozaru/mallow-preview:pr-<n>-<sha>
                                              │ mallow-previews.timer (2 min)
                                              ▼
                    https://preview.mallow.money/pr/<n> ─► preview-1..3.mallow.money (staging login)
```

One-time setup, after staging (section 1). Same command to update it after a change in `deploy/previews/`:

```bash
curl -fsSL https://github.com/Neozaru/mallow/archive/main.tar.gz | tar xz -C /tmp && sudo bash /tmp/mallow-main/deploy/previews/install.sh
```

- A browser gives the password once: a cookie then opens the four hosts for 90 days. To make every browser log in again
  (lost device, password changed): `sudo rm /etc/apache2/mallow-previews-token.conf`, then run the setup command again.
- The 3 newest open PRs that change the app have a preview. It stops when the PR closes. List: https://preview.mallow.money
- While a push is being built, `/pr/<n>` says it is coming and reloads by itself (or the older preview stays up).
  After 20 minutes it says that the build probably failed, with a link to the PR's checks.
- Previews need `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` in `/opt/mallow/staging.env`, else they crash in the browser
  (the list says so). After adding it: `sudo docker rm -f mallow-preview-{1,2,3}`, the next run starts them again.
- Previews run unreviewed code on public RPCs. **Don't enter exchange API keys, don't sign with a wallet that holds funds.**
- Logs: `journalctl -u mallow-previews` (sync), `sudo docker logs mallow-preview-1` (app).
- Off: `sudo systemctl disable --now mallow-previews.timer && sudo docker rm -f mallow-preview-{1,2,3}`; to remove the
  site too, `sudo a2dissite mallow-previews && sudo systemctl reload apache2`.

Test of the script, offline (fake GitHub and Docker), and of the vhosts with a local Apache: `yarn test:previews`.

Why and security: `docs/decisions/0011-pr-previews.md`.

## 4. Database (one time)

mallow keeps the opportunities (ADR 0022) and the saved portfolios (ADR 0024: wallets and manual positions) in
PostgreSQL, one server per environment, next to the app in `compose.yaml`. Without it the app works from memory and
portfolios stay in the browser: nothing changes until these commands are run. They are safe to run
again, and the app is only stopped while its container is recreated (a few seconds).

Staging, once the version with the database is on `:staging`:

```bash
cd /opt/mallow
# 1. New compose.yaml (the old one is kept, once)
sudo cp -n compose.yaml compose.yaml.before-db
sudo curl -fsSL -o compose.yaml https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/compose.yaml
# 2. One password per environment, readable by root only. An existing file is left as it is.
#    Both files now: compose.yaml names both.
sudo bash -c 'umask 077; for e in staging prod; do [ -f db-$e.env ] || printf "POSTGRES_USER=mallow_$e\nPOSTGRES_DB=mallow_$e\nPOSTGRES_PASSWORD=%s\n" "$(openssl rand -hex 24)" > db-$e.env; done'
# 3. Tell staging where its database is (only if staging.env doesn't say already)
sudo bash -c 'grep -q "^DATABASE_URL=." staging.env || printf "\nDATABASE_URL=postgres://mallow_staging:%s@db-staging:5432/mallow_staging\n" "$(sed -n "s/^POSTGRES_PASSWORD=//p" db-staging.env)" >> staging.env'
# 4. Database first, then the app
sudo docker compose up -d --wait db-staging
sudo docker compose up -d staging
# 5. Check: the start line, no "Database unavailable", and about 16 rows after a minute
sudo docker logs mallow-staging 2>&1 | grep -E 'Opportunities|Database'
sudo docker compose exec db-staging psql -U mallow_staging -d mallow_staging -c 'SELECT adapter_id, fetched_at FROM opportunity_results ORDER BY 1'
```

Prod, after *Promote staging to prod* (step 2 above already made `db-prod.env`):

```bash
cd /opt/mallow
sudo bash -c 'grep -q "^DATABASE_URL=." prod.env || printf "\nDATABASE_URL=postgres://mallow_prod:%s@db-prod:5432/mallow_prod\n" "$(sed -n "s/^POSTGRES_PASSWORD=//p" db-prod.env)" >> prod.env'
sudo docker compose --profile prod up -d --wait db-prod
sudo docker compose --profile prod up -d prod
sudo docker logs mallow-prod 2>&1 | grep -E 'Opportunities|Database'
sudo docker compose --profile prod exec db-prod psql -U mallow_prod -d mallow_prod -c 'SELECT adapter_id, fetched_at FROM opportunity_results ORDER BY 1'
```

- Data: Docker volumes `mallow-deploy_db-staging-data` and `mallow-deploy_db-prod-data`. No backup: opportunities are
  fetched again, and each browser sends its portfolio again on its next visit (`portfolios` holds users' wallet
  addresses). Don't `docker compose down -v` all the same: a portfolio is only back once its owner visits.
- The password is set when the volume is first created. Changing it later: `ALTER USER` in `psql`, then both env files.
- Watchtower does not update PostgreSQL. A minor version: change the tag in `compose.yaml`, then `up -d --wait`.
  A major one needs a dump and restore.
- Off: remove the `DATABASE_URL` line and run `up -d` again: the app works from memory.

## Features on / off

Stocks (the Stocks tabs and their routes) are on unless `staging.env` or `prod.env` says `FEATURE_STOCKS=off`. The same
image runs both ways. The container must be created again to read the file (`docker restart` doesn't read it):

```bash
cd /opt/mallow
echo 'FEATURE_STOCKS=off' | sudo tee -a prod.env    # or staging.env
sudo docker compose --profile prod up -d            # staging: sudo docker compose up -d
```

Back on: remove the line and run the same `up -d`. A page already open keeps the old setting until it is reloaded.

Backup stock prices (ADR 0026) need no switch. Add `COINGECKO_API_KEY=<free Demo key>` to `staging.env` or `prod.env` to
have them refreshed ahead of visitors, then the same `up -d`. One key on both spends its monthly calls twice as fast:
use two keys, or set `COINGECKO_REFRESH_MINUTES=10` or more on each.

Saving portfolios on the server (ADR 0024) works the same way with `FEATURE_REMOTE_SETTINGS=off`. It also needs the
database of section 4. Off, the saved rows stay, and browsers use their own copy.

## Kill switch

`sudo docker stop mallow-watchtower` freezes both environments on their current image.
