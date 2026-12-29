#!/usr/bin/env bash
# One-time setup of the PR previews on the server. Safe to run again: also how to update the script or vhosts.
#   curl -fsSL https://github.com/Neozaru/mallow/archive/main.tar.gz | tar xz -C /tmp && sudo bash /tmp/mallow-main/deploy/previews/install.sh
# Doesn't touch staging, prod, Watchtower or their vhosts. Remove: see deploy/README.md.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
HOSTS=(preview.mallow.money preview-1.mallow.money preview-2.mallow.money preview-3.mallow.money)
stop() { echo "STOP: $*" >&2; exit 1; }

echo "== Checks (nothing changed yet)"
[ "$(id -u)" = 0 ] || stop "run with sudo"
grep -q ghcr.io /root/.docker/config.json 2> /dev/null || stop "root is not logged in to ghcr.io (deploy/README.md, step 1)"
[ -s /etc/apache2/.htpasswd-mallow-staging ] || stop "no staging password file, or an empty one (deploy/README.md, step 4)"
command -v certbot > /dev/null || stop "certbot is missing"
iptables -nL DOCKER-USER > /dev/null || stop "no DOCKER-USER chain: Docker doesn't use iptables here"
for host in "${HOSTS[@]}"; do getent hosts "$host" > /dev/null || stop "$host doesn't resolve: add it to the DNS"; done
for port in 3101 3102 3103; do
  if ss -ltnH "sport = :$port" | grep -q . && ! docker ps --format '{{.Names}} {{.Ports}}' | grep -q "^mallow-preview-.*:$port->"; then
    stop "port $port is already used"
  fi
done
command -v jq > /dev/null || apt-get install -y jq
apachectl configtest 2> /dev/null || stop "the current Apache config is already broken (apachectl configtest)"

echo "== Files"
install -m 755 mallow-previews.sh /usr/local/sbin/mallow-previews
install -m 644 mallow-previews.service mallow-previews.timer /etc/systemd/system/
install -d -m 755 /var/lib/mallow-previews /var/lib/mallow-previews/www /var/lib/mallow-previews/acme
# Apache refuses the HTTPS vhost while this file is missing. The timer fills it; an existing one is kept.
touch /var/lib/mallow-previews/map.txt
install -m 644 mallow-previews.conf /etc/apache2/sites-available/mallow-previews.conf
# Root only, kept by later runs. Remove it and run this again to make every browser log in again.
bash token.sh /etc/apache2/mallow-previews-token.conf

echo "== Apache and certificate"
reload_apache() {
  apachectl configtest || { a2dissite -q mallow-previews; stop "bad vhost: disabled again, Apache not reloaded"; }
  systemctl reload apache2
}
a2enmod -q proxy proxy_http headers auth_basic env rewrite ssl macro
a2ensite -q mallow-previews
reload_apache
certbot certonly --webroot -w /var/lib/mallow-previews/acme --cert-name preview.mallow.money \
  -d "$(IFS=,; echo "${HOSTS[*]}")" --non-interactive --keep-until-expiring --deploy-hook "systemctl reload apache2"
reload_apache

echo "== Timer"
systemctl daemon-reload
systemctl enable -q --now mallow-previews.timer
systemctl start mallow-previews.service
journalctl -u mallow-previews.service -n 20 --no-pager -o cat
code=$(curl -s -o /dev/null -w '%{http_code}' https://preview.mallow.money/)
[ "$code" = 401 ] || stop "https://preview.mallow.money answers $code, expected 401"
echo "OK: https://preview.mallow.money (staging login)"
