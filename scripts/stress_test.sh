#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${COMPARISON_BASE_URL:-http://localhost:4000}"
REQUESTS="${STRESS_REQUESTS:-1000}"
BASE_URL="${BASE_URL%/}"

run_phase() {
  local protocol="$1"
  local -a pids=()
  local succeeded=0
  local failed=0

  echo "=== Ejecutando ${REQUESTS} inserciones ${protocol} (concurrencia máxima) ==="
  for ((i = 1; i <= REQUESTS; i++)); do
    if [[ "$protocol" == "REST" ]]; then
      curl -fsS -X POST "$BASE_URL/rest/insert/cliente" \
        -H 'Content-Type: application/json' \
        -d "{\"nombre\":\"Cliente$i\",\"email\":\"cliente$i@example.test\",\"ciudad\":\"CDMX\"}" \
        >/dev/null &
    else
      curl -fsS -X POST "$BASE_URL/graphql" \
        -H 'Content-Type: application/json' \
        -d "{\"query\":\"mutation InsertCliente(\$nombre: String!, \$email: String!, \$ciudad: String!) { insertCliente(nombre: \$nombre, email: \$email, ciudad: \$ciudad) { success message insertedId } }\",\"variables\":{\"nombre\":\"Cliente$i\",\"email\":\"cliente$i@example.test\",\"ciudad\":\"CDMX\"}}" \
        >/dev/null &
    fi
    pids+=("$!")
  done

  for pid in "${pids[@]}"; do
    if wait "$pid"; then
      ((succeeded += 1))
    else
      ((failed += 1))
    fi
  done
  printf "%s completed: %d | errors: %d\n" "$protocol" "$succeeded" "$failed"
}

printf 'Comparison target: %s\n' "$BASE_URL"
printf 'This is a capacity/stress scenario, not the primary latency benchmark.\n\n'
run_phase REST
# Wait for the REST batch to drain before GraphQL to avoid cross-test interference.
run_phase GraphQL
printf '\nCheck /metrics and Grafana for each phase. Set STRESS_REQUESTS to lower the load.\n'