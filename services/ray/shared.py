"""Shared MongoDB helpers and Ray task used by both migrated APIs."""

from __future__ import annotations

import os
from datetime import datetime
from decimal import Decimal
from functools import lru_cache
from typing import Any

import ray
from bson import ObjectId
from bson.decimal128 import Decimal128
from pymongo import MongoClient


@lru_cache(maxsize=8)
def get_mongo_client(uri: str) -> MongoClient:
    return MongoClient(uri, serverSelectionTimeoutMS=10_000)


def mongo_uri() -> str:
    value = os.getenv("RAY_MONGO_URI") or os.getenv("MONGO_URI")
    if not value:
        raise RuntimeError("Configura RAY_MONGO_URI o MONGO_URI")
    return value


def database_name(variable: str = "CLIENTDB", default: str = "baseDR") -> str:
    return os.getenv(variable, default)


def json_value(value: Any) -> Any:
    """Convert BSON values into the JSON representation returned by the Node APIs."""
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, Decimal128):
        return {"$numberDecimal": str(value.to_decimal())}
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        iso_value = value.isoformat()
        return iso_value.replace("+00:00", "Z")
    if isinstance(value, dict):
        return {key: json_value(item) for key, item in value.items()}
    if isinstance(value, list):
        return [json_value(item) for item in value]
    return value


def insert_document(collection_name: str, document: dict[str, Any]) -> str:
    db = get_mongo_client(mongo_uri())[database_name("DB_NAME")]
    if collection_name not in db.list_collection_names():
        raise ValueError(f"Colección '{collection_name}' no existe en MongoDB")
    result = db[collection_name].insert_one(document)
    return str(result.inserted_id)


@ray.remote

def fetch_collection(
    uri: str,
    db_name: str,
    collection_name: str,
    offset: int = 0,
    size: int = 0,
    projection: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """Run one MongoDB read in a Ray worker and return JSON-safe documents."""
    db = get_mongo_client(uri)[db_name]
    cursor = db[collection_name].find({}, projection).skip(offset)
    if size > 0:
        cursor = cursor.limit(size)
    return [json_value(document) for document in cursor]
