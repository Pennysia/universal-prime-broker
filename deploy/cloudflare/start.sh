#!/bin/sh
set -eu

export NODE_ENV=production
export API_HOST=127.0.0.1
export API_PORT=4020
export HOSTNAME=0.0.0.0
export PORT=3000
export API_ORIGIN="http://127.0.0.1:4020"
export NEXT_TELEMETRY_DISABLED=1

SERVER_PID=""
WEB_PID=""

shutdown() {
  if [ -n "$WEB_PID" ]; then kill -TERM "$WEB_PID" 2>/dev/null || true; fi
  if [ -n "$SERVER_PID" ]; then kill -TERM "$SERVER_PID" 2>/dev/null || true; fi
  wait 2>/dev/null || true
  exit 0
}

trap shutdown TERM INT

# Boot pre-bundled API (~100ms) and Next.js in parallel to minimize cold-start time on 0.5 vCPU.
# worker.ts gates public traffic on `/api/v1/meta` through port 3000 so neither
# process serves traffic until both Next.js and the internal API are ready.
(cd /app/apps/server && exec node dist/main.mjs) &
SERVER_PID=$!

(cd /app/apps/web && exec node ./node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3000) &
WEB_PID=$!

# Exit immediately if either process crashes so Cloudflare Containers restarts cleanly.
while kill -0 "$SERVER_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 2
done

shutdown
exit 1
