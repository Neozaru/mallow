# Deploy (staging + prod)

```
merge on main ─► docker-build.yml ─► ghcr.io/neozaru/mallow:staging + :sha-<short>
                                              │ Watchtower polls (5 min)
                                              ▼
                                   mallow-staging :3001 ─► https://staging.mallow.money (basic auth)

Actions ▸ "Promote staging to prod" ─► :staging digest retagged :prod (+ :latest), no rebuild
                                              │ Watchtower
                                              ▼
                                   mallow-prod :3000 ─► https://mallow.money
```

GitHub never connects to the server: the server pulls from GHCR. Rollback = run *Promote staging to prod*
with `tag: sha-<short>` of a previous build.

Assumptions: nginx on the host + certbot (`--nginx` plugin), Docker ≥ 25 (API ≥ 1.43). Server files live
in `/opt/mallow`. All commands as a sudoer.

## 1. Staging (prod untouched)

Needs one merge on main with the new `docker-build.yml`, so that `:staging` exists.

```bash
# 0. Check what is there
docker version --format '{{.Server.Version}}'; nginx -v; sudo ls /etc/letsencrypt/live/
sudo docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
sudo grep -q ghcr.io /root/.docker/config.json && echo "ghcr login OK" || echo "ghcr login MISSING"

# 1. GHCR login, only if MISSING (classic PAT with read:packages only)
read -rs GHCR_PAT && echo "$GHCR_PAT" | sudo docker login ghcr.io -u Neozaru --password-stdin; unset GHCR_PAT

# 2. Files
sudo mkdir -p /opt/mallow && cd /opt/mallow
sudo curl -fsSLO https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/compose.yaml
sudo cp /PATH/TO/CURRENT/.env.local staging.env      # current prod env as a base
echo 'TRUST_PROXY=1' | sudo tee -a staging.env
sudo chmod 600 staging.env

# 3. Start staging + watchtower (prod is behind the "prod" profile, not started)
sudo docker compose pull && sudo docker compose up -d
sudo docker compose ps
curl -sI http://127.0.0.1:3001/ | head -1

# 4. nginx vhost + basic auth
printf 'neozaru:%s\n' "$(openssl passwd -apr1)" | sudo tee /etc/nginx/.htpasswd-mallow-staging >/dev/null
sudo chown root:www-data /etc/nginx/.htpasswd-mallow-staging && sudo chmod 640 /etc/nginx/.htpasswd-mallow-staging
sudo curl -fsSL -o /etc/nginx/sites-available/staging.mallow.money \
  https://raw.githubusercontent.com/Neozaru/mallow/main/deploy/staging.mallow.money.conf
sudo ln -s /etc/nginx/sites-available/staging.mallow.money /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# 5. HTTPS (separate cert, mallow.money cert untouched)
sudo certbot --nginx -d staging.mallow.money --redirect

# 6. Check
curl -sI https://staging.mallow.money/ | head -1               # 401
curl -sI -u neozaru https://staging.mallow.money/pro | head -1  # 200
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
grep -rn proxy_pass /etc/nginx/sites-enabled/                     # mallow.money must point at 127.0.0.1:3000 / localhost:3000

# Rollback to legacy: sudo docker compose --profile prod stop prod && sudo docker start <LEGACY_CONTAINER>
# Once happy:         sudo docker rm <LEGACY_CONTAINER>
```

From then on, `prod` must stay in the profile list: use `sudo docker compose --profile prod up -d`
(or `COMPOSE_PROFILES=prod` in `/opt/mallow/.env`).

## Kill switch

`sudo docker stop mallow-watchtower` freezes both environments on their current image.
