"""Ray Serve proof of concept for the existing aggregated REST dataset route.

This is an isolated migration pilot; it does not replace the current Node.js API.
"""

from __future__ import annotations

import asyncio
import os
import time
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any

import ray
from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import FastAPI, HTTPException, Query
from ray import serve
from pymongo import MongoClient

COLLECTIONS = (
    "clientes",
    "datosfacturas",
    "facturas",
    "productos",
    "variaciones",
)


def _mongo_uri() -> str:
    uri = os.getenv("MONGO_URI")
    if not uri:
        raise RuntimeError("La variable MONGO_URI es obligatoria")
    return uri


def _json_value(value: Any) -> Any:
    """Convert BSON values to the JSON representation returned by the Node API."""
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, Decimal128):
        return str(value.to_decimal())
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _json_value(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_value(item) for item in value]
    return value


@ray.remote

def _fetch_collection(
    mongo_uri: str, db_name: str, collection_name: str, offset: int, size: int
) -> list[dict[str, Any]]:
    """Fetch one collection in a Ray worker, allowing the five reads to run concurrently."""
    client = MongoClient(mongo_uri, serverSelectionTimeoutMS=10_000)
    try:
        cursor = client[db_name][collection_name].find({}).skip(offset)
        if size > 0:
            cursor = cursor.limit(size)
        return [_json_value(document) for document in cursor]
    finally:
        client.close()


app = FastAPI(title="Research API - Ray pilot", version="0.1.0")


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "ray_nodes": sum(1 for node in ray.nodes() if node.get("Alive")),
    }


@app.get("/rest", responses={503: {"description": "MongoDB no disponible o fallo de consulta"}})
async def get_all(
    size: Annotated[int, Query(ge=0)] = 0,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    """Pilot port of research-api's GET /rest aggregate route."""
    started = time.perf_counter()
    mongo_uri = _mongo_uri()
    db_name = os.getenv("CLIENTDB", "baseDR")
    refs = [
        _fetch_collection.remote(mongo_uri, db_name, name, offset, size)
        for name in COLLECTIONS
    ]

    try:
        results = await asyncio.to_thread(ray.get, refs)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Error consultando MongoDB: {exc}") from exc

    elapsed_ms = (time.perf_counter() - started) * 1000
    return {
        "responseTimeMs": elapsed_ms,
        **dict(zip(COLLECTIONS, results)),
    }


@serve.deployment
@serve.ingress(app)
class ResearchApi:
    """Expose the pilot REST routes through Ray Serve."""


application = ResearchApi.bind()
