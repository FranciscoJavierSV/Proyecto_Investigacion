"""Ray Serve port of the REST-vs-GraphQL insertion comparison API."""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any

from ariadne import MutationType, ObjectType, QueryType, make_executable_schema
from ariadne.asgi import GraphQL
from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST

from metrics import (
    api_graphql_errors_total,
    api_graphql_inserts_total,
    api_graphql_latency_ms,
    api_rest_errors_total,
    api_rest_inserts_total,
    api_rest_latency_ms,
    prometheus_text,
)
from shared import database_name, get_mongo_client, insert_document, mongo_uri

router = APIRouter(prefix="/comparison")


def _document_for(collection: str, values: dict[str, Any]) -> dict[str, Any]:
    if collection == "clientes":
        required = ("nombre", "email", "ciudad")
    elif collection == "productos":
        required = ("nombre", "precio", "stock")
    else:
        required = ("numero", "monto", "estado")
    missing = [key for key in required if key not in values or values[key] is None or values[key] == ""]
    if missing:
        raise ValueError(f"Faltan campos: {', '.join(required)}")
    return {**{key: values[key] for key in required}, "createdAt": datetime.now(timezone.utc)}


async def _rest_insert(collection: str, values: dict[str, Any]):
    started = time.perf_counter()
    try:
        document = _document_for(collection, values)
        inserted_id = await asyncio.to_thread(insert_document, collection, document)
    except Exception as exc:
        api_rest_errors_total.inc()
        return JSONResponse(status_code=400, content={"success": False, "message": str(exc)})

    latency_ms = (time.perf_counter() - started) * 1000
    api_rest_inserts_total.inc()
    api_rest_latency_ms.observe(latency_ms)
    return {
        "success": True,
        "message": f"{collection[:-1].capitalize() if collection != 'clientes' else 'Cliente'} insertado",
        "insertedId": inserted_id,
        "latency_ms": latency_ms,
    }


@router.post("/rest/insert/cliente")
async def insert_cliente_rest(values: dict[str, Any] = Body(...)):
    return await _rest_insert("clientes", values)


@router.post("/rest/insert/producto")
async def insert_producto_rest(values: dict[str, Any] = Body(...)):
    return await _rest_insert("productos", values)


@router.post("/rest/insert/factura")
async def insert_factura_rest(values: dict[str, Any] = Body(...)):
    return await _rest_insert("facturas", values)


@router.get("/health")
async def comparison_health():
    try:
        db = get_mongo_client(mongo_uri())[database_name("DB_NAME")]
        await asyncio.to_thread(db.command, "ping")
        return {"status": "ok", "db": "connected"}
    except Exception as exc:
        return JSONResponse(status_code=503, content={"status": "error", "message": str(exc)})


@router.get("/metrics")
async def comparison_metrics():
    return Response(prometheus_text(), media_type=CONTENT_TYPE_LATEST)


TYPE_DEFS = """
    type Resultado {
        success: Boolean!
        message: String!
        insertedId: String
    }
    type Query {
        ping: String!
    }
    type Mutation {
        insertCliente(nombre: String!, email: String!, ciudad: String!): Resultado!
        insertProducto(nombre: String!, precio: Float!, stock: Int!): Resultado!
        insertFactura(numero: String!, monto: Float!, estado: String!): Resultado!
    }
"""

query = QueryType()
mutation = MutationType()
resultado = ObjectType("Resultado")
query.set_field("ping", lambda *_: "pong")


async def _graphql_insert(collection: str, values: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        document = _document_for(collection, values)
        inserted_id = await asyncio.to_thread(insert_document, collection, document)
        latency_ms = (time.perf_counter() - started) * 1000
        api_graphql_inserts_total.inc()
        api_graphql_latency_ms.observe(latency_ms)
        label = "Cliente" if collection == "clientes" else collection[:-1].capitalize()
        return {"success": True, "message": f"{label} insertado", "insertedId": inserted_id}
    except Exception as exc:
        api_graphql_errors_total.inc()
        return {"success": False, "message": str(exc), "insertedId": None}


@mutation.field("insertCliente")
async def insert_cliente_graphql(_, info, nombre: str, email: str, ciudad: str):
    return await _graphql_insert("clientes", {"nombre": nombre, "email": email, "ciudad": ciudad})


@mutation.field("insertProducto")
async def insert_producto_graphql(_, info, nombre: str, precio: float, stock: int):
    return await _graphql_insert("productos", {"nombre": nombre, "precio": precio, "stock": stock})


@mutation.field("insertFactura")
async def insert_factura_graphql(_, info, numero: str, monto: float, estado: str):
    return await _graphql_insert("facturas", {"numero": numero, "monto": monto, "estado": estado})


schema = make_executable_schema(TYPE_DEFS, [query, mutation, resultado])
graphql_app = GraphQL(schema)
