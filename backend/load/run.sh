#!/usr/bin/env bash
# The load test: a throwaway exchange, a mixed day of traffic ramped until
# it breaks, and a report. Nothing touches the dev chain (8545), the dev
# backend (3000), the dev schema or the dev uploads.
#
#   K6=/path/to/k6 npm run load            (from backend/)
#
# 1. A new Anvil chain on 8546 (as the dev chain runs: 15 s blocks, mixed
#    mining), the contracts deployed on it.
# 2. Its own schema (load_test) in the dev database, reset with the sample
#    data, then LOAD_SELLERS sellers holding For Sale receipts (each crop
#    checked, taken in and put up for sale) and LOAD_BUYERS buyers (setup.cjs).
# 3. A second backend on 3100 from the build, with every rate limit raised:
#    all the traffic comes from one address.
# 4. k6 runs day.js while watch.mjs samples the machine every 5 s.
# 5. report.mjs writes the report; then everything is removed, except the
#    report (and the raw results if LOAD_KEEP=1), in $LOAD_WORK.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$(dirname "$HERE")"
CONTRACTS="$(dirname "$BACKEND")/contracts"
WORK="${LOAD_WORK:-$(mktemp -d -t exchange-load-XXXXXX)}"
K6="${K6:-k6}"
CHAIN_PORT=8546
API_PORT=3100
SCHEMA=load_test
DEPLOYMENT=load-test
mkdir -p "$WORK/uploads"

command -v "$K6" >/dev/null || { echo "k6 not found: set K6=/path/to/k6" >&2; exit 1; }
for port in $CHAIN_PORT $API_PORT; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Port $port is in use; the load test needs it free." >&2
    exit 1
  fi
done

# The backend reads .env itself (the environment below wins); only the
# database address is needed here.
BASE_DB="$(grep -E '^DATABASE_URL=' "$BACKEND/.env" | head -1 | cut -d= -f2- | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//')"
[ -n "$BASE_DB" ] || { echo "No DATABASE_URL in backend/.env" >&2; exit 1; }

# The run writes several GB to the database; a full disk takes Postgres down.
DATA_DIR="$(psql "$BASE_DB" -Atc 'SHOW data_directory' 2>/dev/null || echo /)"
FREE_GB=$(( $(df --output=avail -k "$DATA_DIR" 2>/dev/null | tail -1 || df --output=avail -k / | tail -1) / 1024 / 1024 ))
if [ "$FREE_GB" -lt "${LOAD_MIN_FREE_GB:-10}" ]; then
  echo "Only ${FREE_GB} GB free on the database's disk; the load test needs ${LOAD_MIN_FREE_GB:-10} GB (LOAD_MIN_FREE_GB)." >&2
  exit 1
fi
export DATABASE_URL="${BASE_DB}$([[ $BASE_DB == *\?* ]] && echo '&' || echo '?')options=-c%20search_path%3D${SCHEMA}"
export CHAIN_RPC_URL="http://127.0.0.1:$CHAIN_PORT"
export CONTRACTS_DEPLOYMENT_DIR="$CONTRACTS/ignition/deployments/$DEPLOYMENT"
export UPLOAD_DIR="$WORK/uploads"
export PORT=$API_PORT
export THROTTLE_LIMIT=10000000 AUTH_THROTTLE_LIMIT=10000000 PUBLIC_THROTTLE_LIMIT=10000000
export DEMO_MODE=false SMS_PROVIDER=memory EMAIL_PROVIDER=memory
export SUPER_ADMIN_PASSWORD="Load-$(head -c 9 /dev/urandom | base64 | tr -d '/+=')"

PIDS=()
cleanup() {
  echo "Cleaning up…"
  for pid in "${PIDS[@]}"; do kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true; done
  psql "$BASE_DB" -qc "DROP SCHEMA IF EXISTS $SCHEMA CASCADE" >/dev/null 2>&1 || true
  rm -rf "$CONTRACTS_DEPLOYMENT_DIR" "$WORK/uploads"
  if [ "${LOAD_KEEP:-0}" != 1 ]; then rm -f "$WORK"/*.csv "$WORK"/*.jsonl "$WORK"/people.json; fi
  echo "Report: $WORK/report.md"
}
trap cleanup EXIT

wait_for() { # url seconds
  for _ in $(seq 1 "$2"); do curl -sf -o /dev/null "$1" && return 0; sleep 1; done
  echo "Gave up waiting for $1" >&2
  return 1
}

echo "1/5 Chain on $CHAIN_PORT…"
(cd "$CONTRACTS" && exec setsid npx anvil --port $CHAIN_PORT --host 127.0.0.1 --accounts 20 \
  --gas-limit 60000000 --block-time 15 --mixed-mining >"$WORK/chain.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do
  curl -sf -X POST -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' \
    "$CHAIN_RPC_URL" >/dev/null && break
  sleep 1
done
(cd "$CONTRACTS" && echo y | npx hardhat ignition deploy ignition/modules/Platform.ts \
  --network chainTests --deployment-id $DEPLOYMENT --reset >"$WORK/deploy.log" 2>&1)

echo "2/5 Schema $SCHEMA, sample data and traders (several minutes)…"
psql "$BASE_DB" -qc "DROP SCHEMA IF EXISTS $SCHEMA CASCADE; CREATE SCHEMA $SCHEMA" >/dev/null
(cd "$BACKEND" && npx nest build >/dev/null)
(cd "$BACKEND" && node dist/scripts/data-reset.js --yes --name "Load Admin" \
  --phone 01799000000 --seed --skip-deploy >"$WORK/reset.log" 2>&1)
(cd "$BACKEND" && node load/setup.cjs "$WORK/people.json" | tee "$WORK/setup.log")

echo "3/5 Backend on $API_PORT…"
(cd "$BACKEND" && exec setsid node dist/main >"$WORK/backend.log" 2>&1) &
PIDS+=($!)
wait_for "http://127.0.0.1:$API_PORT/api/health" 120

echo "4/5 The day (about 20 minutes with the full schedule)…"
node "$HERE/watch.mjs" "$WORK/watch.jsonl" $API_PORT $CHAIN_PORT "$SCHEMA" &
PIDS+=($!)
"$K6" run --quiet --out "csv=$WORK/k6.csv" --summary-export "$WORK/summary.json" \
  -e BASE="http://127.0.0.1:$API_PORT" -e PEOPLE="$WORK/people.json" -e STAGES="${LOAD_STAGES:-$HERE/stages.json}" \
  "$HERE/day.js" | tee "$WORK/k6.log" || true

echo "5/5 Report…"
node "$HERE/report.mjs" "$WORK" | tee "$WORK/report.md"
