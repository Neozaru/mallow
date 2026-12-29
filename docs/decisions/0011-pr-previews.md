# 0011 — One preview instance per PR, on our server

Status: accepted when merged (2026-12-25)

## Context

Neozaru wants to open and test each PR's app, also from a phone, before merging. No extra spending. GitHub has no
inbound access to the server (ADR 0005). Agent PRs are written from public issue text, so at preview time their
code is unreviewed: treat it as hostile.

## Decision

- `pr-preview.yml` builds the PR's image and pushes it to a separate private package, `mallow-preview`. PR code runs only in
  the `build` job (read-only token, no secret); the `publish` job has the write token and never runs the image.
- The server pulls. `deploy/previews/mallow-previews.sh` (systemd timer, 2 min) reads the open PRs from GitHub's public
  API, runs one container per PR and stops those of closed PRs. It is installed by hand, so a merge can't change it.
- 3 fixed slots (`preview-1..3.mallow.money`), given to the newest PRs. `preview.mallow.money/pr/<n>` redirects to the slot,
  so the link in the PR never changes. Fixed names need one ordinary certificate, no wildcard and no DNS API key.
- PRs that don't change the image (docs, workflows) get no preview: it would be staging again.

## Security

- No fork PR: checked in the workflow and again on the server.
- No secret in the container: no `ALCHEMY_API_KEY` (public RPCs), only the WalletConnect id, which is public.
- Container: non-root, read-only disk, no capability, no volume, no Docker socket; 768 MB, 1 CPU, 256 processes.
- Network: no access to the host, other containers or private ranges; out = DNS and ports 80/443. No firewall, no preview.
- Apache: staging login, `noindex`, and the password is removed before the request reaches the preview.
- The browser is asked once (issue #101): a login sets a cookie for 90 days, `HttpOnly` and `Secure`, that opens the four
  hosts without the password. It is removed, like the password, before the request reaches the preview. Its value is one
  random token for everybody, made on the server by `install.sh` (root only, not in the repo). Changing the password
  doesn't end it: removing `/etc/apache2/mallow-previews-token.conf` and running `install.sh` again does.
  Its `Domain` is `mallow.money` (the only one the four hosts share), so the browser also sends it to prod and staging.

Remaining risk: a malicious PR can show a malicious page to the person testing it, and a slot is reused by later PRs, which
can read what the browser stored there. Hence: no exchange API key and no funded wallet in a preview.

## Rejected

- **Vercel Hobby** (free, less setup): on Hobby the
  [commit author must own the team](https://vercel.com/docs/deployments/troubleshoot-project-collaboration), which doesn't
  fit mallow-agent's commits, and it is a third party connected to the repo.
- **Watchtower for previews**: it updates existing containers; it doesn't create or remove one per PR.
- **A self-hosted runner or SSH from Actions**: inbound access to the server from a public repo.
- **`pr-<n>.mallow.money`**: needs a wildcard certificate, so a DNS API key on the server.
