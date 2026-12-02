"""Prometheus metrics and append-only logs compatible with the existing APIs."""

from __future__ import annotations

import json
import os
import socket
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from prometheus_client import (
    CollectorRegistry,
    Counter,
    GCCollector,
    Gauge,
    Histogram,
    PlatformCollector,
    ProcessCollector,
    generate_latest,
)

REGISTRY = CollectorRegistry()
ProcessCollector(registry=REGISTRY)
PlatformCollector(registry=REGISTRY)
GCCollector(registry=REGISTRY)

# Research API metrics.
http_request_duration = Histogram(
    "http_request_duration_ms", "Duración de requests en ms", ["api_type"],
    buckets=[1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000], registry=REGISTRY,
)
http_requests_total = Counter(
    "http_requests_total", "Total de requests", ["api_type"], registry=REGISTRY,
)
response_size_bytes = Histogram(
    "response_size_bytes", "Tamaño del payload en bytes", ["api_type"],
    buckets=[500, 1000, 5000, 10000, 50000, 100000, 500000, 1000000, 5000000, 10000000], registry=REGISTRY,
)
ttfb_ms = Histogram(
    "ttfb_ms", "Time to First Byte", ["api_type"],
    buckets=[1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000], registry=REGISTRY,
)
errors_total = Counter(
    "errors_total", "Errores totales", ["api_type"], registry=REGISTRY,
)
cpu_usage_percent = Gauge(
    "cpu_usage_percent", "Uso de CPU en ms durante la solicitud", ["api_type"], registry=REGISTRY,
)
memory_usage_bytes = Gauge(
    "memory_usage_bytes", "Uso de memoria", ["api_type"], registry=REGISTRY,
)
db_fetch_duration = Histogram(
    "db_fetch_duration_ms", "Duración total de fetch a la BD en ms",
    ["api_type", "operation"], buckets=[1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
    registry=REGISTRY,
)
http_responses_total = Counter(
    "http_responses_total", "Respuestas HTTP por código de estado",
    ["api_type", "status_code"], registry=REGISTRY,
)
http_active_requests = Gauge(
    "http_active_requests", "Requests HTTP actualmente en proceso", ["api_type"], registry=REGISTRY,
)

# API comparison metrics.
api_rest_inserts_total = Counter(
    "api_rest_inserts_total", "Total de inserciones vía REST", registry=REGISTRY,
)
api_graphql_inserts_total = Counter(
    "api_graphql_inserts_total", "Total de inserciones vía GraphQL", registry=REGISTRY,
)
api_rest_errors_total = Counter(
    "api_rest_errors_total", "Errores en REST", registry=REGISTRY,
)
api_graphql_errors_total = Counter(
    "api_graphql_errors_total", "Errores en GraphQL", registry=REGISTRY,
)
api_requests_total = Counter(
    "api_requests_total", "Total de peticiones recibidas por tipo de API",
    ["api_type"], registry=REGISTRY,
)
api_responses_total = Counter(
    "api_responses_total", "Total de respuestas por tipo de API y estado HTTP",
    ["api_type", "status_code"], registry=REGISTRY,
)
api_active_requests = Gauge(
    "api_active_requests", "Peticiones activas por tipo de API", ["api_type"], registry=REGISTRY,
)
api_rest_latency_ms = Histogram(
    "api_rest_latency_ms", "Latencia REST en ms", buckets=[1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000], registry=REGISTRY,
)
api_graphql_latency_ms = Histogram(
    "api_graphql_latency_ms", "Latencia GraphQL en ms", buckets=[1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000], registry=REGISTRY,
)

_log_lock = threading.Lock()


def _log_paths() -> tuple[Path, Path, Path, Path]:
    root = Path(os.getenv("RAY_METRICS_DIR", str(Path.home() / ".ray-project-logs")))
    root.mkdir(parents=True, exist_ok=True)
    host = os.getenv("HOSTNAME") or socket.gethostname()
    host = host.replace("/", "_")
    return (
        root / f"metrics-{host}.jsonl",
        root / f"Historial_metricas-{host}.log",
        root / f"api_comparison_metrics-{host}.prom",
        root / f"api_comparison_metrics-{host}.log",
    )


def write_metrics_log(data: dict[str, Any]) -> None:
    """Append machine-readable and human-readable request evidence per node."""
    json_path, text_path, _, _ = _log_paths()
    entry = dict(data)
    entry.setdefault("timestamp", datetime.now(timezone.utc).isoformat())
    mem_mb = float(entry.get("memoryUsage", 0) or 0) / 1024 / 1024
    text = (
        f"\nCONSULTA: {entry.get('queryName', 'unknown')}\n\n"
        f"Response Time: {entry.get('responseTime', entry.get('total_ms', 'n/a'))} ms\n"
        f"TTFB: {entry.get('ttfb', 'n/a')} ms\n"
        f"Payload Size: {entry.get('payloadSize', entry.get('payload_bytes', 0))} bytes\n"
        f"CPU Usage: {entry.get('cpuUsage', 0)} ms\n"
        f"Memory Usage: {mem_mb:.2f} MB\n"
        f"Errors: {entry.get('errors', 0)}\n\n"
        "====================================================\n"
    )
    with _log_lock:
        json_path.open("a", encoding="utf-8").write(json.dumps(entry, default=str) + "\n")
        text_path.open("a", encoding="utf-8").write(text)


def record_db_fetch(api_type: str, operation: str, elapsed_ms: float) -> None:
    db_fetch_duration.labels(api_type=api_type, operation=operation).observe(elapsed_ms)


def record_request(
    *, api_type: str, method: str, path: str, status_code: int,
    elapsed_ms: float, payload_size: int, cpu_ms: float, memory_bytes: int,
    persist_log: bool = True,
) -> None:
    """Update both metric families and persist the same fields used by the Node logger."""
    labels = {"api_type": api_type}
    http_request_duration.labels(**labels).observe(elapsed_ms)
    http_requests_total.labels(**labels).inc()
    response_size_bytes.labels(**labels).observe(payload_size)
    ttfb_ms.labels(**labels).observe(elapsed_ms)
    http_responses_total.labels(api_type=api_type, status_code=str(status_code)).inc()
    cpu_usage_percent.labels(**labels).set(cpu_ms)
    memory_usage_bytes.labels(**labels).set(memory_bytes)
    if status_code >= 500:
        errors_total.labels(**labels).inc()

    if path.startswith("/comparison/"):
        api_requests_total.labels(api_type=api_type).inc()
        api_responses_total.labels(api_type=api_type, status_code=str(status_code)).inc()
        if api_type == "rest":
            api_rest_latency_ms.observe(elapsed_ms)
        else:
            api_graphql_latency_ms.observe(elapsed_ms)

    if persist_log:
        write_metrics_log({
            "queryName": f"{api_type.upper()} - {method} {path}",
            "responseTime": f"{elapsed_ms:.2f}",
            "ttfb": f"{elapsed_ms:.2f}",
            "payloadSize": payload_size,
            "cpuUsage": f"{cpu_ms:.2f}",
            "memoryUsage": memory_bytes,
            "errors": int(status_code >= 400),
        })


def prometheus_text() -> bytes:
    _, _, comparison_metrics_path, comparison_log_path = _log_paths()
    text = generate_latest(REGISTRY)
    try:
        comparison_metrics_path.write_bytes(text)
        snapshot = (
            f"# Metrics snapshot {datetime.now(timezone.utc).isoformat()}\n"
            f"{text.decode('utf-8')}\n"
        )
        with comparison_log_path.open("a", encoding="utf-8") as metrics_log:
            metrics_log.write(snapshot)
    except OSError:
        pass
    return text
