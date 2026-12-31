#!/bin/sh
# Starts a built ledger image against a PostgreSQL database and checks it the way a host would.
# Usage: scripts/container-check.sh IMAGE DATABASE_URL
# Uses the host network so the container reaches a database on localhost. Never prints the secret.
set -eu
IMAGE="$1"; DB="$2"; PORT="${CHECK_PORT:-8187}"; NAME="ledger-check-$$"
SECRET="$(head -c 48 /dev/urandom | base64 | tr -d '\n')"
fail() { echo "FAIL: $1"; docker logs "$NAME" 2>&1 | tail -20; docker rm -f "$NAME" >/dev/null 2>&1 || true; exit 1; }
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

# 1. Refuses to start without a proper secret.
if docker run --rm --network host -e PORT="$PORT" -e DATABASE_URL="$DB" -e LEDGER_SHARED_SECRET=short "$IMAGE" >/dev/null 2>&1; then
  echo "FAIL: started with a short LEDGER_SHARED_SECRET"; exit 1
fi
echo "ok   refuses a short secret"

# 2. Starts, migrates and reports healthy.
docker run -d --name "$NAME" --network host -e PORT="$PORT" -e DATABASE_URL="$DB" -e LEDGER_SHARED_SECRET="$SECRET" "$IMAGE" >/dev/null
i=0; until curl -fs "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 30 ] && fail "no answer on /health after 30s"; sleep 1; done
body="$(curl -fs "http://127.0.0.1:$PORT/health")"
echo "$body" | grep -q '"database":"ok"' || fail "health: $body"
echo "$body" | grep -q '"schema":"[0-9]' || fail "no migration reported: $body"
echo "ok   healthy: $body"
docker logs "$NAME" 2>&1 | grep -q "app ticker off" || fail "app ticker did not start"
echo "ok   app ticker started (off without APP_URL)"

# 3. Refuses unsigned calls.
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/v1/balance" -H 'content-type: application/json' -d '{}')"
[ "$code" = 401 ] || fail "unsigned call answered $code, expected 401"
echo "ok   unsigned calls get 401"

# 4. Accepts a signed call (prices for a model that has none: an empty list).
ts="$(date +%s)"; path=/v1/prices; body='{"providerModelIds":["check.model"]}'
sig="$(printf '%s' "$ts.POST.$path.$body" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.*= //')"
res="$(curl -s -X POST "http://127.0.0.1:$PORT$path" -H 'content-type: application/json' -H "x-advarix-timestamp: $ts" -H "x-advarix-signature: $sig" -d "$body")"
echo "$res" | grep -q '"data":\[\]' || fail "signed call: $res"
echo "ok   signed calls work"

# 5. Runs as a non-root user and the Docker health check passes.
[ "$(docker inspect "$NAME" --format '{{.Config.User}}')" = node ] || fail "not running as the node user"
i=0; until [ "$(docker inspect "$NAME" --format '{{.State.Health.Status}}')" = healthy ]; do i=$((i+1)); [ $i -gt 60 ] && fail "Docker health check not healthy after 60s"; sleep 1; done
echo "ok   runs as node; Docker health check healthy"

# 6. Restarting is safe: migrations are already applied.
docker restart "$NAME" >/dev/null
i=0; until curl -fs "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 30 ] && fail "no answer after restart"; sleep 1; done
docker logs "$NAME" 2>&1 | grep -q "Nothing to apply" || fail "migrations ran again on restart"
echo "ok   restart is safe"
echo "PASS"
