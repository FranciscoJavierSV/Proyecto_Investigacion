"""Ray-backed port of the Research API REST and GraphQL read endpoints."""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any

from ariadne import ObjectType, ScalarType, make_executable_schema
from ariadne.asgi import GraphQL
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from graphql import value_from_ast_untyped
from graphql.language import ast
from prometheus_client import CONTENT_TYPE_LATEST
import ray

from metrics import prometheus_text, record_db_fetch, write_metrics_log
from shared import database_name, fetch_collection, json_value, mongo_uri

COLLECTIONS = {
    "clientes": "clientes",
    "facturas": "facturas",
    "datosfacturas": "datosfacturas",
    "productos": "productos",
    "variaciones": "variaciones",
}

router = APIRouter(prefix="/research")


def _pagination(request: Request) -> tuple[int, int]:
    try:
        size = max(0, int(request.query_params.get("size", "0")))
        offset = max(0, int(request.query_params.get("offset", "0")))
    except ValueError as exc:
        raise ValueError("size y offset deben ser enteros no negativos") from exc
    return size, offset


async def _fetch_one(request: Request, collection: str, response_key: str, operation: str):
    started = time.perf_counter()
    try:
        size, offset = _pagination(request)
        ref = fetch_collection.remote(
            mongo_uri(), database_name(), collection, offset, size
        )
        rows = await asyncio.to_thread(ray.get, ref)
    except Exception as exc:
        return JSONResponse(status_code=500, content={"message": str(exc)})
    elapsed_ms = (time.perf_counter() - started) * 1000
    record_db_fetch("rest", operation, elapsed_ms)
    return {"responseTimeMs": elapsed_ms, response_key: rows}


@router.get("/rest")
async def get_all(request: Request):
    started = time.perf_counter()
    try:
        size, offset = _pagination(request)
        uri, db_name = mongo_uri(), database_name()
        refs = {
            key: fetch_collection.remote(uri, db_name, collection, offset, size)
            for key, collection in COLLECTIONS.items()
        }
        fetched = await asyncio.to_thread(ray.get, list(refs.values()))
        results = dict(zip(refs, fetched))
    except Exception as exc:
        return JSONResponse(status_code=500, content={"message": str(exc)})

    elapsed_ms = (time.perf_counter() - started) * 1000
    record_db_fetch("rest", "all_collections", elapsed_ms)
    return {"responseTimeMs": elapsed_ms, **results}


@router.get("/rest/clientes")
async def get_clientes(request: Request):
    return await _fetch_one(request, "clientes", "clientes", "clientes_list")


@router.get("/rest/productos")
async def get_productos(request: Request):
    return await _fetch_one(request, "productos", "productos", "productos_list")


@router.get("/rest/facturas")
async def get_facturas(request: Request):
    return await _fetch_one(request, "facturas", "facturas", "facturas_list")


@router.get("/rest/datosfacturas")
async def get_datosfacturas(request: Request):
    return await _fetch_one(request, "datosfacturas", "datosfacturas", "datosfacturas_list")


@router.get("/rest/variaciones")
async def get_variaciones(request: Request):
    return await _fetch_one(request, "variaciones", "variaciones", "variaciones_list")


@router.get("/metrics")
def research_metrics():
    return Response(prometheus_text(), media_type=CONTENT_TYPE_LATEST)


TYPE_DEFS = """
    scalar JSON

    type Query {
        obtenerDataset(input: DatasetInput): DatasetResult
    }

    input DatasetInput {
        limit: Int = 100
        offset: Int = 0
    }

    type DatasetResult {
        tiempoMs: Float
        clientes: PaginatedClientes
        facturas: PaginatedFacturas
        datosfacturas: PaginatedDatosFacturas
        productos: PaginatedProductos
        variaciones: PaginatedVariaciones
    }
    type PaginatedClientes { data: [Cliente] }
    type PaginatedFacturas { data: [Factura] }
    type PaginatedDatosFacturas { data: [DatosFactura] }
    type PaginatedProductos { data: [Producto] }
    type PaginatedVariaciones { data: [Variacion] }

    type Cliente {
        _id: ID id: Int nombre: String apepat: String apemat: String correo: String
        rfc: String tipoDePersona: Int tipo: Int _type: String activo: Boolean
        fechaRegistro: String telefonos: [JSON] listaPrecios: JSON direccionEnvio: JSON
        direccionFacturacion: JSON saldoAFavor: JSON historialListaPrecios: [JSON]
        _idSucursal: String _idEmpresa: String _idUsuario: String _idAccesoUsuario: String
        rutaFoto: String nombreFoto: String
    }
    type Factura {
        _id: ID id: Int _idCliente: String fecha: String activo: Boolean subtotal: Float
        descuento: Float iva: Float total: Float observaciones: String _idSucursal: String
        _idEmpresa: String _idUsuario: String _idAccesoUsuario: String formaDePago: String
        moneda: String tipoDeComprobante: String usoDelCFDI: String metodoDePago: String
        _idArchivoFiscal: String serie: String folio: Int uuid: String version: String
        ieps: Float retencionIeps: Float tieneRetencionIeps: Boolean tipoDeCambio: Float _type: String
    }
    type DatosFactura {
        _id: ID id: Int _idFactura: String claveProdServ: String claveUnidad: String
        total_retenciones: String iva_total: Float descuento: Float iva_unitario: String
        precio_total: String precio_unitario: String producto: String detalle: String
        cantidad_producto: Int por_iva_unitario: String ret_iva: String ret_isr: String
        cantidad_dcto: String trasladoIeps: Float porcentajeTrasladoIeps: Float
        tieneTrasladoIeps: Boolean retencionIeps: Float porcentajeRetencionIeps: Float
        tieneRetencionIeps: Boolean _idEmpresa: String _type: String
    }
    type Producto {
        _id: ID id: Int fechaRegistro: String activo: Boolean nombre: String descripcion: String
        tieneVariaciones: Boolean incluyeIva: Boolean registroLote: Boolean controlLote: Boolean
        ingresoRapido: Boolean proveedores: [JSON] historialProveedores: [JSON]
        _idCSat_ClaveUnidad: String _idCSat_ClaveProdServ: String porcentajeIva: Float
        porcentajeIvaCosto: Float costoIncluyeIva: Boolean incluirDescuento: Boolean
        _idSucursal: String _idEmpresa: String _idUsuario: String _idAccesoUsuario: String
        _idMoneda: String _idMonedaCosto: String precio: Float costo: Float _type: String
    }
    type Variacion {
        _id: ID id: Int fechaRegistro: String activo: Boolean tieneColores: Boolean default: Boolean
        nombre: String descripcion: String upc: String colores: [JSON] imagenes: [JSON]
        precios: [JSON] especificaciones: [JSON] equivalencias: [JSON] _idProducto: String
        _idSucursal: String _idEmpresa: String _idUsuario: String _idAccesoUsuario: String _type: String
    }
"""


json_scalar = ScalarType("JSON")
json_scalar.set_serializer(json_value)
json_scalar.set_value_parser(lambda value: value)
json_scalar.set_literal_parser(value_from_ast_untyped)
query = ObjectType("Query")


def _field_name(node: ast.FieldNode) -> str:
    return node.name.value


def _expand_selections(selections, fragments, visited=None):
    visited = visited or set()
    for selection in selections or []:
        if isinstance(selection, ast.FieldNode):
            yield selection
        elif isinstance(selection, ast.InlineFragmentNode):
            yield from _expand_selections(selection.selection_set.selections, fragments, visited)
        elif isinstance(selection, ast.FragmentSpreadNode) and selection.name.value not in visited:
            visited.add(selection.name.value)
            fragment = fragments.get(selection.name.value)
            if fragment:
                yield from _expand_selections(fragment.selection_set.selections, fragments, visited)


def _selected_projection(info, collection_name: str) -> dict[str, int] | None:
    raw_info = info
    requested_collection = None
    for root in raw_info.field_nodes:
        for field in _expand_selections(root.selection_set.selections, raw_info.fragments):
            if _field_name(field) == collection_name:
                requested_collection = field
                break
    if requested_collection is None or requested_collection.selection_set is None:
        return None

    data_field = next(
        (field for field in _expand_selections(requested_collection.selection_set.selections, raw_info.fragments)
         if _field_name(field) == "data"),
        None,
    )
    if data_field is None or data_field.selection_set is None:
        return None
    names = {
        _field_name(field)
        for field in _expand_selections(data_field.selection_set.selections, raw_info.fragments)
    }
    return dict.fromkeys(names, 1) or None


@query.field("obtenerDataset")
async def resolve_dataset(_, info, input=None):
    started = time.perf_counter()
    limit = (input or {}).get("limit") or 100
    offset = (input or {}).get("offset", 0)
    selected = set()
    for node in info.field_nodes:
        selected.update(
            _field_name(field)
            for field in _expand_selections(node.selection_set.selections, info.fragments)
        )

    uri, db_name = mongo_uri(), database_name()
    refs = {}
    for name in COLLECTIONS:
        if name in selected:
            refs[name] = fetch_collection.remote(
                uri, db_name, COLLECTIONS[name], offset, limit,
                _selected_projection(info, name),
            )
    db_started = time.perf_counter()
    fetched = await asyncio.to_thread(ray.get, list(refs.values())) if refs else []
    rows = dict(zip(refs, fetched))
    db_elapsed_ms = (time.perf_counter() - db_started) * 1000
    record_db_fetch("graphql", "obtenerDataset", db_elapsed_ms)

    elapsed_ms = (time.perf_counter() - started) * 1000
    result = {
        "tiempoMs": elapsed_ms,
        **{name: {"data": rows.get(name, [])} for name in COLLECTIONS},
    }
    serialized = json.dumps(result, default=str)
    operation = info.operation.name.value if info.operation.name else "obtenerDataset"
    write_metrics_log({
        "queryName": f"GraphQL - {operation} - limit {limit} - offset {offset}",
        "responseTime": f"{elapsed_ms:.2f}",
        "ttfb": f"{(time.perf_counter() - started) * 1000:.2f}",
        "payloadSize": len(serialized.encode("utf-8")),
        "cpuUsage": 0,
        "memoryUsage": 0,
        "errors": 0,
        "request_id": None,
        "api_type": "graphql",
        "operation": "obtenerDataset",
        "limit": limit,
        "offset": offset,
        "requestedFields": sorted(selected),
        "db_fetch_ms": round(db_elapsed_ms, 2),
        "total_ms": round(elapsed_ms, 2),
        "returned_counts": {name: len(rows.get(name, [])) for name in COLLECTIONS},
        "serialize_ms": 0,
        "payload_bytes": len(serialized.encode("utf-8")),
    })
    return result


schema = make_executable_schema(TYPE_DEFS, [query, json_scalar])


def graphql_context(request, data):
    return {"request": request}


graphql_app = GraphQL(schema, context_value=graphql_context)
