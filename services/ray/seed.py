"""Distributed Ray data generator that keeps Kafka as the ingestion transport.

Run this from the Ray head after Kafka, topic-init, and the existing consumer are
running. Ray workers generate compatible documents and publish them to Kafka;
the Node consumer remains responsible for batched MongoDB inserts and stats.
"""

from __future__ import annotations

import json
import math
import os
import random
import time
from datetime import datetime, timezone
from typing import Any

import ray
from bson import ObjectId
from faker import Faker
from kafka import KafkaProducer
from pymongo import MongoClient


SUCURSALES = [
    "5f4564baf25d554a7f2b2818",
    "5f4564baf25d554a7f2b2819",
    "5f4564baf25d554a7f2b281a",
    "5f4564baf25d554a7f2b281b",
    "5f4564baf25d554a7f2b281c",
]
EMPRESAS = ["5fd9545f6dce8d6e9f0c7dde", "5fd9545f6dce8d6e9f0c7ddf"]
LISTAS_PRECIOS = [
    "5f453c37ba107821fcc5a9f6",
    "5f453c37ba107821fcc5a9f7",
    "5f453c37ba107821fcc5a9f8",
]
MONEDAS = [
    "5ee39ccc67afd517cc89dcd5",
    "5ee39ccc67afd517cc89dcd6",
    "5ee39ccc67afd517cc89dcd7",
]
UNIDADES = [
    "5ee39b9b67afd517cc89d72d",
    "5ee39b9b67afd517cc89d72e",
    "5ee39b9b67afd517cc89d72f",
    "5ee39b9b67afd517cc89d730",
    "5ee39b9b67afd517cc89d731",
]
CLAVES_PROD = [
    "5ee39b4867afd517cc8905e1",
    "5ee39b4867afd517cc8905e2",
    "5ee39b4867afd517cc8905e3",
]


def _faker(seed: int) -> Faker:
    fake = Faker("es_MX")
    fake.seed_instance(seed)
    return fake


def _producer(brokers: list[str]) -> KafkaProducer:
    return KafkaProducer(
        bootstrap_servers=brokers,
        value_serializer=lambda value: json.dumps(value, ensure_ascii=False).encode("utf-8"),
        compression_type="gzip",
        acks=1,
        retries=8,
        max_in_flight_requests_per_connection=1,
        request_timeout_ms=30_000,
    )


def _publish(producer: KafkaProducer, topic: str, documents: list[dict[str, Any]]) -> int:
    for document in documents:
        producer.send(topic, value=document)
    producer.flush()
    return len(documents)


def _new_document(fake: Faker, record_type: str, index: int) -> dict[str, Any]:
    now = datetime.now(timezone.utc).isoformat()
    if record_type == "clientes":
        first = fake.first_name()
        paternal = fake.last_name()
        maternal = fake.last_name()
        branch = random.choice(SUCURSALES)
        return {
            "_id": str(ObjectId()),
            "listaPrecios": {
                "fechaRegistro": fake.date_time_between(start_date="-5y", end_date="now", tzinfo=timezone.utc).isoformat(),
                "_idListaPrecios": random.choice(LISTAS_PRECIOS),
            },
            "fechaRegistro": fake.date_time_between(start_date="-5y", end_date="now", tzinfo=timezone.utc).isoformat(),
            "activo": random.random() < 0.8,
            "direccionEnvio": {
                "idCodigoPostal": random.randint(1, 999), "idEstado": random.randint(1, 32),
                "idCiudad": random.randint(1, 500), "calle": fake.street_name(),
                "colonia": fake.secondary_address(), "numeroExterior": str(random.randint(1, 999)),
                "numeroInterior": None,
            },
            "direccionesIguales": random.random() < 0.7,
            "direccionFacturacion": {
                "idCodigoPostal": random.randint(1, 999), "idEstado": random.randint(1, 32),
                "idCiudad": random.randint(1, 500), "calle": fake.street_name(),
                "colonia": fake.secondary_address(), "numeroExterior": str(random.randint(1, 999)),
                "numeroInterior": None,
            },
            "tieneRepresentante": random.random() < 0.2,
            "telefonos": [{"tipo": random.choice(["casa", "móvil", "trabajo"]), "numero": fake.phone_number()}
                          for _ in range(random.randint(0, 3))],
            "historialListaPrecios": [], "tipoDePersona": random.choice([1, 2]),
            "correo": fake.email(), "rutaFoto": "default\\foto\\foto.jpg", "nombreFoto": "foto.jpg",
            "nombre": first.upper(), "apepat": paternal.upper(), "apemat": maternal.upper(),
            "rfc": f"{paternal[:2]}{maternal[:2]}{first[:2]}{random.randint(100000, 999999)}".upper(),
            "_idSucursal": branch, "_idAccesoUsuario": str(ObjectId()), "_idUsuario": str(ObjectId()),
            "id": index, "__v": 0, "_idEmpresa": random.choice(EMPRESAS),
            "saldoAFavor": f"{random.uniform(0, 5000):.2f}", "tipo": random.choice([1, 2, 3]),
            "_type": "clientes",
        }

    if record_type == "productos":
        return {
            "_id": str(ObjectId()), "fechaRegistro": now, "activo": random.random() < 0.85,
            "proveedores": [], "tieneVariaciones": random.random() < 0.6,
            "incluyeIva": bool(random.getrandbits(1)), "registroLote": random.random() < 0.3,
            "controlLote": random.random() < 0.3, "ingresoRapido": random.random() < 0.7,
            "nombre": fake.catch_phrase(), "descripcion": fake.text(max_nb_chars=120),
            "_idCSat_ClaveUnidad": random.choice(UNIDADES), "_idCSat_ClaveProdServ": random.choice(CLAVES_PROD),
            "porcentajeIva": random.choice([0, 8, 16]), "historialProveedores": [],
            "_idSucursal": random.choice(SUCURSALES), "_idAccesoUsuario": str(ObjectId()),
            "_idUsuario": str(ObjectId()), "id": index, "__v": 0,
            "_idEmpresa": random.choice(EMPRESAS), "costoIncluyeIva": bool(random.getrandbits(1)),
            "incluirDescuento": random.random() < 0.8, "porcentajeIvaCosto": random.choice([0, 8, 16]),
            "_idMoneda": random.choice(MONEDAS), "_idMonedaCosto": random.choice(MONEDAS),
            "precio": round(random.uniform(10, 10000), 2), "costo": round(random.uniform(5, 5000), 2),
            "_type": "productos",
        }

    raise ValueError(f"Tipo de documento no soportado: {record_type}")


def _publish_generated(
    record_type: str, start: int, end: int, batch_size: int,
    brokers: list[str], topic: str,
) -> int:
    fake = _faker(start)
    producer = _producer(brokers)
    sent = 0
    try:
        for chunk_start in range(start, end, batch_size):
            documents = [
                _new_document(fake, record_type, index)
                for index in range(chunk_start, min(chunk_start + batch_size, end))
            ]
            sent += _publish(producer, topic, documents)
    finally:
        producer.close()
    return sent


def _variation_for(product: dict[str, Any], index: int, fake: Faker) -> dict[str, Any]:
    price = round(float(product.get("precio") or 100), 2)
    return {
        "_id": str(ObjectId()), "fechaRegistro": datetime.now(timezone.utc).isoformat(),
        "activo": True, "tieneColores": False, "default": index == 0,
        "colores": [], "imagenes": [],
        "precios": [{
            "_id": str(ObjectId()), "fechaRegistro": datetime.now(timezone.utc).isoformat(),
            "activo": True, "precio": round(price * 1.1, 2), "_idListaPrecios": LISTAS_PRECIOS[0],
        }],
        "especificaciones": [], "nombre": f"{product.get('nombre', 'Producto')} - {random.choice(['S', 'M', 'L', 'XL'])}",
        "upc": fake.bothify(text="??????????").upper(), "descripcion": product.get("descripcion", ""),
        "equivalencias": [], "_idProducto": str(product["_id"]),
        "_idUsuario": product.get("_idUsuario"), "_idAccesoUsuario": product.get("_idAccesoUsuario"),
        "_idSucursal": product.get("_idSucursal"), "id": index, "__v": 0,
        "_idEmpresa": product.get("_idEmpresa"), "_type": "variaciones",
    }


@ray.remote
def _seed_variations(
    start: int, end: int, uri: str, db_name: str, batch_size: int,
    brokers: list[str], topic: str,
) -> int:
    mongo = MongoClient(uri, serverSelectionTimeoutMS=10_000)
    producer = _producer(brokers)
    fake = _faker(start)
    sent = 0
    try:
        collection = mongo[db_name]["productos"]
        cursor = collection.find().skip(start).limit(end - start)
        buffer = []
        for index, product in enumerate(cursor, start=start):
            buffer.append(_variation_for(product, index, fake))
            if len(buffer) >= batch_size:
                sent += _publish(producer, topic, buffer)
                buffer = []
        if buffer:
            sent += _publish(producer, topic, buffer)
    finally:
        producer.close()
        mongo.close()
    return sent


def _invoice_for(index: int, client: dict[str, Any], fake: Faker) -> dict[str, Any]:
    subtotal = round(random.uniform(0, 5000), 2)
    discount = round(subtotal * 0.1, 2)
    tax = round((subtotal - discount) * 0.16, 2)
    return {
        "_id": str(ObjectId()), "_idCliente": str(client["_id"]),
        "fecha": fake.date_time_between(start_date="-5y", end_date="now", tzinfo=timezone.utc).isoformat(),
        "activo": True, "subtotal": subtotal, "descuento": discount, "iva": tax,
        "total": round(subtotal - discount + tax, 2), "observaciones": "",
        "_idSucursal": client.get("_idSucursal"), "_idEmpresa": client.get("_idEmpresa"),
        "_idUsuario": client.get("_idUsuario"), "_idAccesoUsuario": client.get("_idAccesoUsuario") or client["_id"],
        "formaDePago": str(ObjectId()), "moneda": str(ObjectId()), "tipoDeComprobante": str(ObjectId()),
        "metodoDePago": str(ObjectId()), "serie": random.choice(["A", "B", "C"]),
        "folio": random.randint(1, 10000), "uuid": fake.uuid4(), "version": "3.3",
        "id": index, "__v": 0, "_type": "facturas",
    }


@ray.remote
def _seed_invoices(
    start: int, end: int, uri: str, db_name: str, batch_size: int,
    brokers: list[str], topic: str,
) -> int:
    mongo = MongoClient(uri, serverSelectionTimeoutMS=10_000)
    producer = _producer(brokers)
    fake = _faker(start)
    sent = 0
    try:
        clients = list(mongo[db_name]["clientes"].find().limit(1000))
        if not clients:
            raise RuntimeError("No hay clientes en MongoDB; genera clientes primero")
        for chunk_start in range(start, end, batch_size):
            documents = [
                _invoice_for(index, random.choice(clients), fake)
                for index in range(chunk_start, min(chunk_start + batch_size, end))
            ]
            sent += _publish(producer, topic, documents)
    finally:
        producer.close()
        mongo.close()
    return sent


def _detail_for(invoice: dict[str, Any], index: int, fake: Faker) -> dict[str, Any]:
    quantity = random.randint(1, 10)
    unit_price = round(random.uniform(0, 1000), 2)
    tax = round(unit_price * 0.16, 2)
    return {
        "_id": str(ObjectId()), "_idFactura": str(invoice["_id"]),
        "claveProdServ": CLAVES_PROD[0], "claveUnidad": UNIDADES[0],
        "total_retenciones": "0", "iva_total": round(tax * quantity, 2), "descuento": 0,
        "iva_unitario": str(tax), "precio_total": str(round(quantity * unit_price, 2)),
        "producto": fake.catch_phrase(), "detalle": "", "cantidad_producto": quantity,
        "precio_unitario": str(unit_price), "por_iva_unitario": "16", "ret_iva": "0",
        "ret_isr": "0", "cantidad_dcto": "0", "id": index, "__v": 0,
        "trasladoIeps": 0, "porcentajeTrasladoIeps": 0, "tieneTrasladoIeps": False,
        "retencionIeps": 0, "porcentajeRetencionIeps": 0, "tieneRetencionIeps": False,
        "_idEmpresa": invoice.get("_idEmpresa"), "_type": "datosfacturas",
    }


@ray.remote
def _seed_invoice_details(
    start: int, end: int, uri: str, db_name: str, batch_size: int,
    brokers: list[str], topic: str,
) -> int:
    mongo = MongoClient(uri, serverSelectionTimeoutMS=10_000)
    producer = _producer(brokers)
    fake = _faker(start)
    sent = 0
    try:
        cursor = mongo[db_name]["facturas"].find().skip(start).limit(end - start)
        buffer: list[dict[str, Any]] = []
        index = 0
        for invoice in cursor:
            for _ in range(random.randint(1, 3)):
                buffer.append(_detail_for(invoice, index, fake))
                index += 1
                if len(buffer) >= batch_size:
                    sent += _publish(producer, topic, buffer)
                    buffer = []
        if buffer:
            sent += _publish(producer, topic, buffer)
    finally:
        producer.close()
        mongo.close()
    return sent


def _ranges(total: int, workers: int) -> list[tuple[int, int]]:
    if total <= 0:
        return []
    workers = min(total, max(1, workers))
    size = math.ceil(total / workers)
    return [(start, min(start + size, total)) for start in range(0, total, size)]


def _dispatch(task, total: int, workers: int, *args) -> int:
    refs = [task.remote(start, end, *args) for start, end in _ranges(total, workers)]
    return sum(ray.get(refs)) if refs else 0


def _wait_for_documents(uri: str, db_name: str, collection: str, baseline: int, count: int, timeout: int) -> None:
    if count <= 0:
        return
    client = MongoClient(uri, serverSelectionTimeoutMS=10_000)
    deadline = time.monotonic() + timeout
    try:
        target = baseline + count
        while time.monotonic() < deadline:
            actual = client[db_name][collection].count_documents({})
            if actual >= target:
                return
            time.sleep(2)
        raise TimeoutError(
            f"El consumer no insertó {collection}: esperado al menos {target}, "
            f"se encontraron {client[db_name][collection].count_documents({})}"
        )
    finally:
        client.close()


def main() -> None:
    uri = os.getenv("RAY_MONGO_URI") or os.getenv("MONGO_URI")
    if not uri:
        raise SystemExit("Configura RAY_MONGO_URI o MONGO_URI antes de ejecutar el seeder Ray")
    db_name = os.getenv("DB_NAME", os.getenv("CLIENTDB", "baseDR"))
    brokers = [value.strip() for value in os.getenv("KAFKA_BROKERS", "localhost:9092").split(",") if value.strip()]
    topic = os.getenv("KAFKA_TOPIC", "data")
    total = int(os.getenv("SEED_N", "500000"))
    customers = int(os.getenv("SEED_N_CLIENTES", str(total)))
    products = int(os.getenv("SEED_N_PRODUCTOS", str(total)))
    invoices = int(os.getenv("SEED_N_FACTURAS", str(total)))
    batch_size = int(os.getenv("SEED_BATCH", "10000"))
    default_workers = max(1, int(ray.cluster_resources().get("CPU", 1)))
    workers = int(os.getenv("RAY_SEED_WORKERS", str(default_workers)))
    timeout = int(os.getenv("RAY_SEED_WAIT_TIMEOUT", "3600"))
    if min(customers, products, invoices) < 0 or batch_size <= 0 or workers <= 0:
        raise SystemExit("SEED_N_* no puede ser negativo; SEED_BATCH y RAY_SEED_WORKERS deben ser positivos")

    client = MongoClient(uri, serverSelectionTimeoutMS=10_000)
    db = client[db_name]
    try:
        plan = [
            ("clientes", customers, _seed_simple("clientes")),
            ("productos", products, _seed_simple("productos")),
        ]
        for collection_name, count, task in plan:
            baseline = db[collection_name].count_documents({})
            sent = _dispatch(task, count, workers, batch_size, brokers, topic)
            _wait_for_documents(uri, db_name, collection_name, baseline, sent, timeout)
            print(f"Ray seed {collection_name}: {sent} documentos enviados e insertados")

        products_total = db["productos"].count_documents({})
        variation_count = products_total // 2
        variation_baseline = db["variaciones"].count_documents({})
        variation_sent = _dispatch(
            _seed_variations, variation_count, workers,
            uri, db_name, batch_size, brokers, topic,
        )
        _wait_for_documents(uri, db_name, "variaciones", variation_baseline, variation_sent, timeout)
        print(f"Ray seed variaciones: {variation_sent} documentos enviados e insertados")

        invoice_baseline = db["facturas"].count_documents({})
        invoice_sent = _dispatch(
            _seed_invoices, invoices, workers,
            uri, db_name, batch_size, brokers, topic,
        )
        _wait_for_documents(uri, db_name, "facturas", invoice_baseline, invoice_sent, timeout)
        print(f"Ray seed facturas: {invoice_sent} documentos enviados e insertados")

        invoice_total = db["facturas"].count_documents({})
        detail_target = invoice_total // 2
        details_baseline = db["datosfacturas"].count_documents({})
        details_sent = _dispatch(
            _seed_invoice_details, detail_target, workers,
            uri, db_name, batch_size, brokers, topic,
        )
        _wait_for_documents(uri, db_name, "datosfacturas", details_baseline, details_sent, timeout)
        print(f"Ray seed datosfacturas: {details_sent} documentos enviados e insertados")
    finally:
        client.close()


def _seed_simple(record_type: str):
    @ray.remote
    def task(start: int, end: int, batch_size: int, brokers: list[str], topic: str) -> int:
        return _publish_generated(record_type, start, end, batch_size, brokers, topic)
    return task


if __name__ == "__main__":
    ray.init(address=os.getenv("RAY_ADDRESS", "auto"))
    try:
        main()
    finally:
        ray.shutdown()
