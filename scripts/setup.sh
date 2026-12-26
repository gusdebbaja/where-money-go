#!/usr/bin/env bash
# Usage: bash scripts/setup.sh /path/to/<application-id>.pem
set -euo pipefail
cd "$(dirname "$0")/.."
key="${1:?Give the path to the .pem key you downloaded from Enable Banking}"
id="$(basename "$key" .pem)"
[[ -f "$key" ]] || { echo "No file at $key"; exit 1; }
[[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "Expected the file to be named <application-id>.pem"; exit 1; }
[[ -e .env ]] && { echo ".env already exists, nothing changed"; exit 1; }
npm install
mkdir -p ~/.secrets && chmod 700 ~/.secrets
install -m 600 "$key" ~/.secrets/eb.pem
(umask 077; cat > .env <<ENV
EB_APP_ID=$id
EB_KEY_PATH=$HOME/.secrets/eb.pem
EB_REDIRECT_URL=https://money.otel-motel.com/callback
EB_PORT=3002
CF_TEAM_DOMAIN=
CF_AUD=
ENV
)
echo "Done. Now run: npm run bank:start"
