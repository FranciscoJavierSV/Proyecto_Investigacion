"""Combined Ray Serve ingress for the migrated Research and Comparison APIs."""

from __future__ import annotations

import time

import psutil
import ray
from fastapi import FastAPI
from ray import serve

from comparison import graphql_app as comparison_graphql
from comparison import router as comparison_router
from metrics import (
    api_active_requests,
    http_active_requests,
    record_request,
)
from research import graphql_app as research_graphql
from research import router as research_router

app = FastAPI(title="Proyecto de investigación - Ray APIs", version="1.0.0")
process = psutil.Process()

app.include_router(research_router)
app.include_router(comparison_router)
app.mount("/research/graphql", research_graphql)
app.mount("/comparison/graphql", comparison_graphql)
process = psutil.Process()


@app.get("/health")
async def health():
    return {"status": "ok", "ray_nodes": sum(1 for node in ray.nodes() if node.get("Alive"))}


class RequestMetricsMiddleware:
    """Measure complete ASGI response bodies without buffering payloads in memory."""

    def __init__(self, application):
        self.application = application

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.application(scope, receive, send)
            return

        path = scope.get("path", "")
        normalized_path = path.rstrip("/") or "/"
        if normalized_path.endswith("/metrics"):
            await self.application(scope, receive, send)
            return

        method = scope.get("method", "GET")
        api_type = "graphql" if normalized_path.endswith("/graphql") else "rest"
        is_comparison = normalized_path.startswith("/comparison/")
        http_active_requests.labels(api_type=api_type).inc()
        if is_comparison:
            api_active_requests.labels(api_type=api_type).inc()

        started = time.perf_counter()
        cpu_before = process.cpu_times()
        status_code = 500
        payload_size = 0

        async def measured_send(message):
            nonlocal status_code, payload_size
            if message["type"] == "http.response.start":
                status_code = message["status"]
            elif message["type"] == "http.response.body":
                payload_size += len(message.get("body", b""))
            await send(message)

        try:
            await self.application(scope, receive, measured_send)
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            cpu_after = process.cpu_times()
            cpu_ms = ((cpu_after.user + cpu_after.system) - (cpu_before.user + cpu_before.system)) * 1000
            record_request(
                api_type=api_type,
                method=method,
                path=normalized_path,
                status_code=status_code,
                elapsed_ms=elapsed_ms,
                payload_size=payload_size,
                cpu_ms=cpu_ms,
                memory_bytes=process.memory_info().rss,
                persist_log=normalized_path != "/research/graphql",
            )
            http_active_requests.labels(api_type=api_type).dec()
            if is_comparison:
                api_active_requests.labels(api_type=api_type).dec()


app.add_middleware(RequestMetricsMiddleware)


@serve.deployment
@serve.ingress(app)
class ProjectApis:
    """Expose both migrated API surfaces through Ray Serve."""


application = ProjectApis.options(
    ray_actor_options={"runtime_env": {"working_dir": "."}},
).bind()
