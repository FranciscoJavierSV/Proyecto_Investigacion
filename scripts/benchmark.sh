#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPEAT="${1:-20}"
SCENARIO="${2:-clientes-catalogo}"
SIZE="${BENCHMARK_SIZE:-50}"

echo "[POSTPUESTO] benchmark_insertions.js deshabilitado: no mutará MongoDB remoto"
node "$SCRIPT_DIR/setup_mongo_indexes.js" --read-only-if-remote
node "$SCRIPT_DIR/enterprise_scenarios.js" \
  --scenario "$SCENARIO" \
  --requests "$REPEAT" \
  --size "$SIZE" \
  --warmup 5
