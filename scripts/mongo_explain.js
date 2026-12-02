#!/usr/bin/env node

const { MongoClient } = require('mongodb');

const uri = process.env.MONGO_URI;
const dbName = process.env.DB_NAME || process.env.CLIENTDB || 'baseDR';
const collectionName = process.argv[2] || 'clientes';
const size = Math.max(1, Number.parseInt(process.env.EXPLAIN_SIZE || '50', 10));

if (!uri) {
  console.error('MONGO_URI is required');
  process.exit(1);
}

const projections = {
  clientes: { id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 },
  productos: { id: 1, nombre: 1, descripcion: 1, precio: 1, activo: 1, tieneVariaciones: 1 },
  facturas: { id: 1, _idCliente: 1, fecha: 1, activo: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 },
  datosfacturas: { id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 },
  variaciones: { id: 1, nombre: 1, descripcion: 1, activo: 1, default: 1, upc: 1, _idProducto: 1, precios: 1 },
};

async function main() {
  const client = new MongoClient(uri);
  await client.connect();

  try {
    const db = client.db(dbName);
    const projection = projections[collectionName] || projections.clientes;
    const cursor = db.collection(collectionName)
      .find({}, { projection })
      .sort({ id: 1 })
      .limit(size);

    const explained = await cursor.explain('executionStats');
    const execution = explained.executionStats || {};
    const result = {
      timestamp: new Date().toISOString(),
      database: dbName,
      collection: collectionName,
      size,
      executionTimeMs: execution.executionTimeMillis ?? null,
      totalKeysExamined: execution.totalKeysExamined ?? null,
      totalDocsExamined: execution.totalDocsExamined ?? null,
      nReturned: execution.nReturned ?? null,
      winningPlan: explained.queryPlanner?.winningPlan || null,
    };

    console.log(JSON.stringify(result, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
