#!/usr/bin/env node
// GUARDA: este script solo puede crear índices; nunca se usa para inserciones de datos.

const { MongoClient } = require('mongodb');

const uri = process.env.MONGO_URI;
const dbName = process.env.DB_NAME || process.env.CLIENTDB || 'baseDR';

if (!uri) {
  console.error('MONGO_URI is required');
  process.exit(1);
}

const indexes = {
  clientes: [
    { key: { id: 1 }, options: { name: 'idx_clientes_id' } },
    { key: { activo: 1, id: 1 }, options: { name: 'idx_clientes_active_id' } },
  ],
  productos: [
    { key: { id: 1 }, options: { name: 'idx_productos_id' } },
    { key: { activo: 1, id: 1 }, options: { name: 'idx_productos_active_id' } },
  ],
  facturas: [
    { key: { id: 1 }, options: { name: 'idx_facturas_id' } },
    { key: { _idCliente: 1, id: 1 }, options: { name: 'idx_facturas_cliente_id' } },
    { key: { fecha: -1, id: 1 }, options: { name: 'idx_facturas_fecha_id' } },
  ],
  datosfacturas: [
    { key: { id: 1 }, options: { name: 'idx_datosfacturas_id' } },
    { key: { _idFactura: 1, id: 1 }, options: { name: 'idx_datosfacturas_factura_id' } },
  ],
  variaciones: [
    { key: { id: 1 }, options: { name: 'idx_variaciones_id' } },
    { key: { _idProducto: 1, id: 1 }, options: { name: 'idx_variaciones_producto_id' } },
  ],
};

async function main() {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const created = [];

  try {
    for (const [collectionName, definitions] of Object.entries(indexes)) {
      const collection = db.collection(collectionName);
      for (const definition of definitions) {
        await collection.createIndex(definition.key, definition.options);
        created.push({ collection: collectionName, name: definition.options.name, key: definition.key });
      }

      const existing = await collection.indexes();
      console.log(`${collectionName}: ${existing.map((index) => index.name).join(', ')}`);
    }

    console.log('\nÍndices creados o confirmados:');
    console.log(JSON.stringify(created, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
