# Sourced by the scripts that publish an agent's text.
# Anthropic / GitHub / Alchemy keys and private keys. Best effort: it catches a plain leak, not an encoded one.
# shellcheck shell=bash
has_secret() {
  grep -qE 'sk-ant-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|g\.alchemy\.com/v2/[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY' "$@"
}
