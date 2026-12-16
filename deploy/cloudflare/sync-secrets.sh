#!/bin/sh
# Uploads runtime API secrets from the repo root .env to the upb-pennysia Cloudflare Worker
# using `wrangler secret bulk` without printing any secret values.
set -eu

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
ENV_FILE="$ROOT/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing $ENV_FILE" >&2
  exit 1
fi

TMP_SECRETS="$(mktemp)"
chmod 600 "$TMP_SECRETS"
trap 'rm -f "$TMP_SECRETS"' EXIT

node -e '
const fs = require("node:fs");
const skip = new Set([
  "API_HOST",
  "API_PORT",
  "API_ORIGIN",
  "ORDER_STORE_PATH",
  "RATE_LIMIT_STORE_PATH",
  "UPB_LIVE",
]);
const out = {};
for (const rawLine of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
  const line = rawLine.trim();
  if (!line || line.startsWith("#")) continue;
  const eq = line.indexOf("=");
  if (eq <= 0) continue;
  const k = line.slice(0, eq).trim();
  let v = line.slice(eq + 1).trim();
  if ((v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("\x27") && v.endsWith("\x27"))) {
    v = v.slice(1, -1);
  }
  if (!v || skip.has(k)) continue;
  out[k] = v;
}
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log("Uploading " + Object.keys(out).length + " runtime secrets to universal-prime-broker...");
' "$ENV_FILE" "$TMP_SECRETS"

npx --yes wrangler secret bulk "$TMP_SECRETS" --config "$DIR/wrangler.jsonc"
