#!/usr/bin/env node

const { MongoClient } = require('mongodb');

const uri = process.env.MONGO_URI;
const dbName = process.env.DB_NAME || process.env.CLIENTDB || 'baseDR';
const required = {
  clientes: ['idx_clientes_id', 'idx_clientes_active_id'],
  productos: ['idx_productos_id', 'idx_productos_active_id'],
  facturas: ['idx_facturas_id', 'idx_facturas_cliente_id', 'idx_facturas_fecha_id'],
  datosfacturas: ['idx_datosfacturas_id', 'idx_datosfacturas_factura_id'],
  variaciones: ['idx_variaciones_id', 'idx_variaciones_producto_id'],
};

if (!uri) {
  console.error('MONGO_URI is required');
  process.exit(1);
}

async function main() {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const missing = [];

  try {
    for (const [collectionName, names] of Object.entries(required)) {
      const indexes = await db.collection(collectionName).indexes();
      const existing = new Set(indexes.map((index) => index.name));
      for (const name of names) {
        if (!existing.has(name)) missing.push(`${collectionName}.${name}`);
      }
    }

    if (missing.length) {
      console.error(`Missing indexes: ${missing.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log(`All benchmark indexes exist in database ${dbName}`);
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
