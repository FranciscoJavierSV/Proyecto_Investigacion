#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

CLUSTER_NAME="${KIND_CLUSTER_NAME:-benchmark-kind}"

if ! command -v kind >/dev/null 2>&1; then
  echo "kind no está instalado"
  exit 1
fi
if ! command -v kubectl >/dev/null 2>&1; then
  echo "kubectl no está instalado"
  exit 1
fi

if ! kind get clusters | grep -Fxq "$CLUSTER_NAME"; then
  kind create cluster --name "$CLUSTER_NAME"
fi

docker build -f services/research-api/Dockerfile.ci -t project-investigation/research-api:ci services/research-api
docker build -f services/ray/Dockerfile.ci -t project-investigation/ray-api:ci services/ray
kind load docker-image project-investigation/research-api:ci --name "$CLUSTER_NAME"
kind load docker-image project-investigation/ray-api:ci --name "$CLUSTER_NAME"

kubectl apply -f deploy/kubernetes/namespace.yaml
kubectl apply -f deploy/kubernetes/mongodb.yaml
kubectl rollout status deployment/mongodb -n benchmark --timeout=180s
kubectl apply -f deploy/kubernetes/research-api.yaml
kubectl apply -f deploy/kubernetes/ray-api.yaml
kubectl rollout status deployment/research-api -n benchmark --timeout=180s
kubectl rollout status deployment/ray-api -n benchmark --timeout=180s

mkdir -p logs
kubectl get pods -n benchmark -o wide > logs/kubernetes-pods.txt
kubectl get services -n benchmark -o wide > logs/kubernetes-services.txt

mkdir -p logs/kind-node logs/kind-ray

kubectl -n benchmark port-forward service/research-api 4001:4000 > logs/kind-node/port-forward.log 2>&1 &
NODE_PF=$!
kubectl -n benchmark port-forward service/ray-api 8000:8000 > logs/kind-ray/port-forward.log 2>&1 &
RAY_PF=$!
trap 'kill "$NODE_PF" "$RAY_PF" 2>/dev/null || true' EXIT

for attempt in $(seq 1 60); do
  curl -fsS http://localhost:4001/health >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS http://localhost:4001/health >/dev/null

for scenario in clientes-catalogo productos-catalogo facturas-resumen datos-factura-resumen variaciones-catalogo factura-cliente-datos; do
  node scripts/enterprise_scenarios.js --scenario "$scenario" --requests "${BENCHMARK_REPETITIONS:-5}" --size "${BENCHMARK_SIZE:-50}" --warmup "${BENCHMARK_WARMUP:-5}" || exit 1
done
cp logs/enterprise_results.json logs/kind-node/enterprise_results.json
node scripts/produce_report.js logs/kind-node/enterprise_results.json
mv logs/benchmark_comparison.csv logs/kind-node/benchmark_comparison.csv
mv logs/benchmark_report.md logs/kind-node/benchmark_report.md

if curl -fsS http://localhost:8000/health >/dev/null 2>&1; then
  for scenario in clientes-catalogo productos-catalogo facturas-resumen datos-factura-resumen variaciones-catalogo; do
    node scripts/ray_benchmark.js --scenario "$scenario" --url http://localhost:8000 --repetitions "${BENCHMARK_REPETITIONS:-5}" --size "${BENCHMARK_SIZE:-50}" --warmup "${BENCHMARK_WARMUP:-5}" || exit 1
  done
else
  echo '{"stack":"ray","platform":"kubernetes-kind","status":"ray-unavailable","ray_health":false}' > logs/kind-ray/status.json
fi
