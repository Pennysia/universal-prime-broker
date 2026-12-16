#!/bin/sh
# Injects public NEXT_PUBLIC_* build args from the build environment into a temporary
# wrangler config (never touching git-tracked wrangler.jsonc) and deploys via Wrangler.
set -eu

DIR="$(cd "$(dirname "$0")" && pwd)"
TMP_CFG="$DIR/.wrangler.build.json"
trap 'rm -f "$TMP_CFG"' EXIT

node -e '
const fs = require("node:fs");
const path = require("node:path");
const dir = process.argv[1];
const raw = fs.readFileSync(path.join(dir, "wrangler.jsonc"), "utf8")
  .replace(/^\s*\/\/.*$/gm, "");
const cfg = JSON.parse(raw);
const keys = [
  "NEXT_PUBLIC_PRIVY_APP_ID",
  "NEXT_PUBLIC_CARD_TOPUP",
  "NEXT_PUBLIC_BANK_DEPOSIT",
  "NEXT_PUBLIC_FUNDING_ENV",
];
const vars = {};
for (const k of keys) {
  const v = (process.env[k] || "").trim();
  if (v) vars[k] = v;
}
if (Object.keys(vars).length > 0 && Array.isArray(cfg.containers) && cfg.containers[0]) {
  cfg.containers[0].image_vars = vars;
}
fs.writeFileSync(process.argv[2], JSON.stringify(cfg, null, 2));
' "$DIR" "$TMP_CFG"

npx --yes wrangler deploy --config "$TMP_CFG" --containers-rollout immediate
