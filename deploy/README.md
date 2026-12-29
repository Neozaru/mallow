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

mallow keeps the opportunities in PostgreSQL (ADR 0022), one server per environment, next to the app in
`compose.yaml`. Without it the app works from memory: nothing changes until these commands are run. They are safe to run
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

- Data: Docker volumes `mallow-deploy_db-staging-data` and `mallow-deploy_db-prod-data`. The opportunities are fetched
  again, so they need no backup. The accounts (section 5) can't be: back them up (5.D), and **never
  `docker compose down -v`**, which deletes the volumes, so every account.
- The password is set when the volume is first created. Changing it later: `ALTER USER` in `psql`, then both env files.
- Watchtower does not update PostgreSQL. A minor version: change the tag in `compose.yaml`, then `up -d --wait`.
  A major one needs a dump and restore.
- Off: remove the `DATABASE_URL` line and run `up -d` again: the app works from memory, and accounts are off.

## 5. Accounts (off until all of this is done)

Sign-in by email code (ADR 0021), kept in the database of section 4: do that one first. Without all the settings of step
C, nothing shows and the accounts tables stay empty. Do staging first, then prod. PR previews never have accounts: never
add these settings to them.

**A. Email (Scaleway), once**

1. Create a [Scaleway](https://console.scaleway.com/) account, then *Transactional Email* (region Paris) ▸ add the
   domain `mail.mallow.money`.
2. In the DNS of `mallow.money`, add what its *DNS records* tab shows: SPF, DKIM, MX and DMARC (start with `p=none`).
   [Guide](https://www.scaleway.com/en/docs/transactional-email/how-to/authenticate-domain/). Wait until it says
   verified (up to 48 h).
3. Create an API key that can only send these emails (IAM application + policy on the project,
   [guide](https://www.scaleway.com/en/docs/transactional-email/how-to/generate-api-keys-for-tem-with-iam/)). Note its
   **secret key** and the **project id**.

**B. Contact address, once.** Create `privacy@mallow.money`, forwarded to you (your registrar's email forwarding is
enough). It is shown on `/privacy`.

**C. Server, per environment** (`staging`, later `prod`). `DATABASE_URL` is already in the env file (section 4).

```bash
cd /opt/mallow
# Two new secrets per environment. Keep a copy of both in your password manager.
openssl rand -base64 32   # BETTER_AUTH_SECRET
openssl rand -base64 32   # ACCOUNTS_KEY: without it, the saved settings can't be read

sudo nano staging.env
```

```ini
BETTER_AUTH_URL=https://staging.mallow.money
BETTER_AUTH_SECRET=...
ACCOUNTS_KEY=...
ACCOUNTS_MAIL_FROM=signin@mail.mallow.money
SCALEWAY_SECRET_KEY=...
SCALEWAY_PROJECT_ID=...
PRIVACY_CONTACT_NAME=mallow
PRIVACY_CONTACT_EMAIL=privacy@mallow.money
```

```bash
sudo docker compose up -d staging                          # prod: sudo docker compose --profile prod up -d prod
sudo docker logs mallow-staging 2>&1 | grep -iE 'accounts|database'   # "Accounts are off: ..." names what is missing
```

Then on the site: Dashboard ▸ *Sign in*, with a Gmail and an Outlook address (check the spam folders), save, sign in
from a second browser, export, delete. For prod, run *Promote staging to prod* first, then the same in `prod.env` with
`BETTER_AUTH_URL=https://mallow.money` and **other** secrets.

**D. Backups** (before the first real user of prod). Every night: `pg_dump` of the accounts tables only, encrypted,
sent off the server, kept 30 days.

```bash
# On your computer, not the server: the private key never goes there. Keep key.txt safe.
age-keygen -o key.txt     # prints the public key: age1...

# On the server
sudo apt-get install -y age rclone
sudo rclone config        # a remote at ANOTHER provider than the server's, e.g. named "off"
printf 'AGE_RECIPIENT=age1...\nBACKUP_REMOTE=off:mallow-backups\nENVIRONMENTS=staging\n' | sudo tee /opt/mallow/backup.env
curl -fsSL https://github.com/Neozaru/mallow/archive/main.tar.gz | tar xz -C /tmp
sudo install -m 755 /tmp/mallow-main/deploy/accounts/backup.sh /usr/local/sbin/mallow-accounts-backup
sudo install -m 644 /tmp/mallow-main/deploy/accounts/mallow-accounts-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now mallow-accounts-backup.timer
sudo systemctl start mallow-accounts-backup && sudo journalctl -u mallow-accounts-backup -n 20
```

`ENVIRONMENTS` in `backup.env` says what is backed up (`"staging prod"` once prod has accounts; default: `prod`).

**Restore** (try it once on staging). On the server, download the day you want and the list of deleted accounts:

```bash
sudo rclone copyto off:mallow-backups/staging/accounts-<day>.sql.age accounts.sql.age
sudo rclone copyto off:mallow-backups/staging/deletions.sql.age deletions.sql.age
```

Decrypt both where the private key is (`age -d -i key.txt -o accounts.sql accounts.sql.age`, the same for
`deletions.sql`), put `accounts.sql` and `deletions.sql` in `/opt/mallow`, then:

```bash
cd /opt/mallow
# On a new, empty database only: start the app once before, it creates the tables (sudo docker compose up -d staging).
sudo docker compose stop staging
db() { sudo docker compose exec -T db-staging psql -q -v ON_ERROR_STOP=1 --single-transaction -U mallow_staging -d mallow_staging; }
# All or nothing: empties the accounts tables, then loads the backup. The list of deleted accounts is not emptied.
{ echo 'TRUNCATE accounts_user, accounts_verification CASCADE;'; cat accounts.sql; } | db
db < deletions.sql                 # adds what the database doesn't know; the app then deletes those accounts again
sudo docker compose start staging
sudo rm accounts.sql accounts.sql.age deletions.sql deletions.sql.age
```

Prod: `--profile prod`, `prod`, `db-prod`, `mallow_prod`. `ACCOUNTS_KEY` must be the one of the day of the backup.

**Off again:** remove `BETTER_AUTH_URL` from the env file and `up -d` again. The data stays in the database.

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
