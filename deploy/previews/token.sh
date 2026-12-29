#!/usr/bin/env bash
# The token of the cookie that remembers a logged-in browser (mallow-previews.conf). Created once, then kept:
# a new one asks every browser for the password again. Readable by its owner only, never printed.
# Usage (install.sh): token.sh <file>
set -euo pipefail
file=$1
umask 077
if ! grep -qxE 'Define MallowPreviewToken [0-9a-f]{64}' "$file" 2> /dev/null; then
  token=$(head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n')
  echo "Define MallowPreviewToken $token" > "$file.new" # echo is a builtin: the token isn't in the process list
  mv "$file.new" "$file"
fi
chmod 600 "$file"
