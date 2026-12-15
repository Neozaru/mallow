# 0005 — Deploy: staging on merge, manual promote to prod, pull-based

Status: proposed (2026-12-15)

## Context

Deploys were manual: `git pull` + `docker build` on the Kimsufi server. GitHub has no inbound
access to the server: no SSH key, no self-hosted runner.

## Decision

- `docker-build.yml` pushes `:staging` and `:sha-<short>` on every merge on main.
- `promote-prod.yml` (manual) retags a pinned digest as `:prod` (and `:latest`, the default tag of the repo-root `compose.yaml`) with
  `docker buildx imagetools create`: no rebuild, prod runs the bytes tested on staging.
- The server pulls: `deploy/compose.yaml` runs `mallow-staging` (:3001), `mallow-prod` (:3000) and
  Watchtower, which polls GHCR every 1 min and recreates a labelled container when its tag moves.
- Watchtower image: `nickfedor/watchtower` (nicholas-fedor fork). `containrrr/watchtower` was archived on
  2025-12-17 and silently fails to recreate containers on Docker 29. The fork is the one the community
  points to, releases regularly (1.25.0, Dec 2026) and negotiates the Docker API version.
- Staging: `staging.mallow.money`, Apache vhost with basic auth, its own Let's Encrypt cert, `noindex`.

## Consequences

- No secret in GitHub for the server; the server only holds a read-only GHCR token.
- Up to 5 min between push and restart; a few seconds of downtime per update (single container).
- Watchtower has the Docker socket (root-equivalent): pinned to a minor version, label-enable only.
