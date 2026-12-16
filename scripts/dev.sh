#!/usr/bin/env bash
# The local stack, one command: the chain (8545), the backend (3000, watch
# mode) and the frontend (5173). Starts only what is down, each detached so
# it outlives the terminal; logs in ~/.local/state/commodity-exchange-dev.
#
# The chain is Anvil, saving its whole state (accounts, contracts, blocks) to
# ~/.local/state/commodity-exchange-dev/chain-state.json every 30 seconds and when stopped,
# and loading it on the next start: work carries on across restarts and
# reboots. The database and uploads keep theirs anyway.
#
# Only when there is no saved chain (the first start, or after dev:reset) is a
# new chain started and the dev data reset with the sample data, the super
# admin's password read from .env.local (git-ignored):
#   SUPER_ADMIN_PASSWORD=...
#
#   npm run dev         start what is down (resetting the data only if needed)
#   npm run dev:stop    stop all three (the chain saves its state first) and
#                       clear Anvil's leftover temporary folders
#   npm run dev:reset   throw the saved chain and data away, start afresh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOGS="$HOME/.local/state/commodity-exchange-dev"
STATE="$LOGS/chain-state.json"
mkdir -p "$LOGS"

# A new chain starts at real time, and the sample data is entered as of
# today. A saved chain's clock moves up to real time when loaded.
# A block at least this often, so the ledger's clock (the latest block's time)
# stays close to real time; transactions are still mined at once.
BLOCK_SECONDS=15

up() { ss -ltn | grep -q ":$1 "; }

# The process group listening on a port, to stop it with its children.
stop_port() {
  local pid pgid
  pid="$(ss -ltnpH "sport = :$1" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  [ -n "$pid" ] || return 0
  pgid="$(ps -o pgid= -p "$pid" | tr -d ' ')"
  kill -- "-$pgid" 2>/dev/null || kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 20); do up "$1" || return 0; sleep 0.5; done
}

wait_port() {
  for _ in $(seq 1 "${2:-60}"); do up "$1" && return 0; sleep 1; done
  echo "Port $1 did not open; see $LOGS" >&2
  return 1
}

start() { # name, dir, command...
  local name="$1" dir="$2"
  shift 2
  # exec: nothing stays behind holding this script's output open.
  (cd "$dir" && exec setsid nohup "$@" >"$LOGS/$name.log" 2>&1 </dev/null) &
}

# The chain, from the saved state if there is one, else new and in the past.
start_chain() {
  local args=(--port 8545 --host 127.0.0.1 --accounts 20 --gas-limit 60000000
    --block-time "$BLOCK_SECONDS" --mixed-mining
    --state "$STATE" --state-interval 30)
  if [ -s "$STATE" ]; then
    echo "Starting the chain (from where you left off)…"
  else
    echo "Starting a new chain…"
    NEW_CHAIN=1
    # 91 days back: the sample data enters 90 days of the market's past,
    # moving the clock forward, and ends at today.
    args+=(--timestamp "$(($(date +%s) - 91 * 86400))")
  fi
  start chain "$ROOT/contracts" npx anvil "${args[@]}"
  wait_port 8545
}

NEW_CHAIN=0

# Anvil leaves a temporary folder of its state behind for every chain it has
# run (gigabytes after the sample data). Once no Anvil is running at all (the
# chain tests run their own), none of them is in use: clear them.
ANVIL_TMP="$HOME/.foundry/anvil/tmp"
clear_anvil_tmp() {
  pgrep -x anvil >/dev/null && return 0
  [ -d "$ANVIL_TMP" ] || return 0
  find "$ANVIL_TMP" -mindepth 1 -maxdepth 1 -name 'anvil-state-*' -exec rm -rf {} +
}

stop_all() {
  for port in 5173 3000 8545; do stop_port "$port"; done
  clear_anvil_tmp
}

case "${1:-}" in
  stop)
    stop_all
    echo "Stopped. The chain is saved in $STATE."
    exit 0
    ;;
  reset)
    stop_all
    rm -f "$STATE"
    echo "Saved chain removed: the data will be reset with the sample data."
    ;;
esac

if ! up 8545; then start_chain; fi

# The contracts the backend uses: on the chain, or the chain is new.
deployed="$ROOT/contracts/ignition/deployments/chain-31337/deployed_addresses.json"
address="$(grep -o '"PlatformModule#AccessRegistry": *"0x[0-9a-fA-F]*"' "$deployed" 2>/dev/null | grep -o '0x[0-9a-fA-F]*' || true)"
code="0x"
if [ -n "$address" ]; then
  code="$(curl -s -X POST -H 'Content-Type: application/json' \
    --data "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getCode\",\"params\":[\"$address\",\"latest\"]}" \
    http://127.0.0.1:8545 | grep -o '"result":"0x[0-9a-fA-F]*"' | cut -d'"' -f4)"
fi

if [ "$code" = "0x" ] || [ -z "$code" ]; then
  password="$(grep -E '^SUPER_ADMIN_PASSWORD=' "$ROOT/.env.local" 2>/dev/null | head -1 | cut -d= -f2- || true)"
  if [ -z "$password" ]; then
    echo "The chain is new and the data must be reset, but .env.local has no SUPER_ADMIN_PASSWORD." >&2
    exit 1
  fi
  echo "The chain is new: resetting the dev data with the sample data (a few minutes)…"
  stop_port 3000
  # The sample data needs a chain whose clock starts in the past: start anew
  # unless this run just did (a saved chain's clock is already at today).
  if [ "$NEW_CHAIN" != 1 ]; then
    stop_port 8545
    clear_anvil_tmp
    rm -f "$STATE"
    start_chain
  fi
  (cd "$ROOT/backend" && SUPER_ADMIN_PASSWORD="$password" npm run data:reset -- \
    --yes --name "Super Admin" --phone 01711000000 --seed >"$LOGS/reset.log" 2>&1) || {
    echo "The reset failed; see $LOGS/reset.log" >&2
    exit 1
  }
  grep -o 'Sign-in details: .*' "$LOGS/reset.log" || true
fi

if ! up 3000; then
  echo "Starting the backend…"
  start backend "$ROOT/backend" npm run start:dev
  wait_port 3000 120
fi

if ! up 5173; then
  echo "Starting the frontend…"
  start frontend "$ROOT/frontend" npx vite --port 5173 --strictPort --host 127.0.0.1
  wait_port 5173
fi

echo "Running: http://localhost:5173 (API :3000, chain :8545). Logs: $LOGS"
