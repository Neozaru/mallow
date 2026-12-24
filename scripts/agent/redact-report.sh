#!/usr/bin/env bash
# Redacts RPC keys in an adapter report, in place. The repo is public, so are its issues and artifacts, and
# viem errors can contain the full RPC URL, i.e. the Alchemy key. Run it before anything uses the report.
# Usage: scripts/agent/redact-report.sh <adapter-report.json>
set -euo pipefail
sed -i -E 's#(g\.alchemy\.com/v2/)[A-Za-z0-9_-]+#\1<redacted>#g; s#(https?://)[^"/ ]*(quiknode|quicknode|infura|ankr)[^" ]*#\1<redacted-rpc>#g' "${1:?report file required}"
