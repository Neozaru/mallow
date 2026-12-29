#!/usr/bin/env bash
# e2e-nightly: starts the production build in the background and waits for it. Env: PORT, ALCHEMY_API_KEY (optional).
set -euo pipefail
# TRUST_PROXY: lets each test be its own visitor for the rate limit (useOwnVisitorIp in e2e/support/app.ts).
TRUST_PROXY=1 DATABASE_URL='' nohup yarn next start -p "$PORT" > "${RUNNER_TEMP:-/tmp}/e2e-server.log" 2>&1 &
for _ in $(seq 1 60); do
  if curl -fs -o /dev/null "http://localhost:$PORT/dashboard"; then echo "Server ready on port $PORT"; exit 0; fi
  sleep 1
done
echo "The server did not start." >&2
exit 1
