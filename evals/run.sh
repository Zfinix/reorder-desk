#!/usr/bin/env bash
# Run the Nkem evals.
#   bun run eval -- --label claude-sonnet-5-5     Nkem on Chord, 10 trials per case
#   bun run eval -- --driver oracle --k 1         check the harness itself against local workers
# The Chord run reads CHORD_API_KEY, CHORD_WORKSPACE_ID, CHORD_TEAMMATE_ID, CHORD_MCP_SERVER_ID,
# REORDER_DESK_URL, REORDER_DESK_KEY, EVAL_WORKER_URL and EVAL_WORKER_KEY from .secrets.local.
set -euo pipefail
cd "$(dirname "$0")/.."

driver=chord
previous=""
for arg in "$@"; do
  [ "$previous" = "--driver" ] && driver="$arg"
  case "$arg" in --driver=*) driver="${arg#--driver=}" ;; esac
  previous="$arg"
done

if [ "$driver" = chord ]; then
  if [ -f .secrets.local ]; then set -a; . ./.secrets.local; set +a; fi
  exec bun evals/run.ts "$@"
fi

count="${EVAL_LOCAL_WORKERS:-4}"
export EVAL_WORKER_KEY=local-eval
pids=()
urls=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT

for i in $(seq 1 "$count"); do
  port=$((8800 + i))
  bunx wrangler dev --env eval --port "$port" --inspector-port $((9300 + i)) \
    --persist-to ".wrangler/evals/$port" \
    --var "PUBLIC_BASE_URL:http://localhost:$port" \
    --var "REORDER_DESK_KEY:$EVAL_WORKER_KEY" \
    --var PAYSTACK_SECRET_KEY: \
    > "/tmp/reorder-desk-eval-$port.log" 2>&1 &
  pids+=($!)
  urls+=("http://localhost:$port")
done

for url in "${urls[@]}"; do
  for _ in $(seq 1 60); do
    curl -sf "$url/health" > /dev/null 2>&1 && break
    sleep 0.5
  done
done

EVAL_WORKERS="$(IFS=,; echo "${urls[*]}")" bun evals/run.ts "$@"
