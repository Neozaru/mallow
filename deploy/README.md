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

# 3. Start staging + watchtower (prod is behind the "prod" profile, not started)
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

## 4. Usage counters (prod only)

A few totals per day, no address and no cookie: `docs/decisions/0020-usage-counters.md`. Off until switched on:

1. Create the contact alias shown on the privacy page, for example `privacy@mallow.money`, forwarding to you.
2. After the merge, wait for the `:staging` build, then run *Promote staging to prod*.
3. On the server:

```bash
cd /opt/mallow
sudo cp compose.yaml compose.yaml.bak
sudo curl -fsSLO https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/compose.yaml
sudo curl -fsSLO https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/stats.sh
diff compose.yaml.bak compose.yaml                  # only your own local changes to put back, if any
printf '\nPRIVACY_CONTACT=privacy@mallow.money\n' | sudo tee -a prod.env
sudo docker compose --profile prod up -d
sudo apt-get install -y jq
```

4. Check: https://mallow.money/privacy says "This browser is counted." Open the Dashboard, then `sudo bash stats.sh`
   shows today (the last 30 days and 12 months).
5. Weekly backup of the one file: `sudo crontab -e`, add
   `0 4 * * 1 docker cp mallow-prod:/data/stats.json /opt/mallow/stats-backup.json`
   (restore: `sudo docker cp stats-backup.json mallow-prod:/data/stats.json`).

- Off: remove `PRIVACY_CONTACT` from `prod.env`, then `sudo docker compose --profile prod up -d`. The counts stay.
- If `sudo docker logs mallow-prod` says `stats not written`, the file is left as it is and nothing is counted: repair
  or remove it (the app is not affected).

## Features on / off

Stocks (the Stocks tabs and their routes) are on unless `staging.env` or `prod.env` says `FEATURE_STOCKS=off`. The same
image runs both ways. The container must be created again to read the file (`docker restart` doesn't read it):

```bash
cd /opt/mallow
echo 'FEATURE_STOCKS=off' | sudo tee -a prod.env    # or staging.env
sudo docker compose --profile prod up -d            # staging: sudo docker compose up -d
```

Back on: remove the line and run the same `up -d`. A page already open keeps the old setting until it is reloaded.

## Kill switch

`sudo docker stop mallow-watchtower` freezes both environments on their current image.
