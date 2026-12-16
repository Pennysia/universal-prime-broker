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

cd /app/apps/server
node --import tsx src/main.ts &
SERVER_PID=$!

# Wait until the internal API passes /healthz before exposing Next.js on port 3000.
i=0
while [ "$i" -lt 60 ]; do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "API server exited before becoming healthy" >&2
    exit 1
  fi
  if node -e 'fetch("http://127.0.0.1:4020/healthz").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'; then
    break
  fi
  i=$((i + 1))
  sleep 0.5
done

cd /app/apps/web
node ./node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3000 &
WEB_PID=$!

# Exit immediately if either process crashes so Cloudflare Containers restarts cleanly.
while kill -0 "$SERVER_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 2
done

shutdown
exit 1
