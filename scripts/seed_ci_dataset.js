#!/usr/bin/env node

const { MongoClient } = require('mongodb');

const uri = process.env.MONGO_URI || 'mongodb://localhost:27017';
const dbName = process.env.DB_NAME || 'baseDR';
const count = Math.max(1, Number.parseInt(process.env.CI_DATA_COUNT || '100', 10));

function clientes() {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    nombre: `Cliente ${index + 1}`,
    apepat: 'Prueba',
    apemat: 'CI',
    correo: `cliente${index + 1}@ci.test`,
    rfc: `RFC${String(index + 1).padStart(6, '0')}`,
    activo: true,
  }));
}

function productos() {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    nombre: `Producto ${index + 1}`,
    descripcion: `Descripción ${index + 1}`,
    precio: 10 + index,
    activo: true,
    tieneVariaciones: true,
  }));
}

function facturas() {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    _idCliente: index + 1,
    fecha: new Date(Date.UTC(2025, 0, 1 + (index % 28))).toISOString(),
    activo: true,
    subtotal: 100 + index,
    descuento: index % 5,
    iva: (100 + index) * 0.16,
    total: (100 + index) * 1.16,
    serie: 'CI',
    folio: index + 1,
  }));
}

function datosfacturas() {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    _idFactura: String(index + 1),
    producto: `Producto ${index + 1}`,
    cantidad_producto: 1 + (index % 5),
    precio_unitario: String(10 + index),
    precio_total: String((10 + index) * (1 + (index % 5))),
    iva_unitario: String((10 + index) * 0.16),
    iva_total: String((10 + index) * (1 + (index % 5)) * 0.16),
    descuento: String(index % 5),
  }));
}

function variaciones() {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    nombre: `Variación ${index + 1}`,
    descripcion: `Descripción variación ${index + 1}`,
    activo: true,
    default: index === 0,
    upc: `UPC-${String(index + 1).padStart(6, '0')}`,
    _idProducto: index + 1,
    precios: [{ precio: 10 + index }],
  }));
}

async function replaceCollection(db, name, documents) {
  const collection = db.collection(name);
  await collection.deleteMany({});
  await collection.insertMany(documents);
}

async function main() {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);

  try {
    await replaceCollection(db, 'clientes', clientes());
    await replaceCollection(db, 'productos', productos());
    await replaceCollection(db, 'facturas', facturas());
    await replaceCollection(db, 'datosfacturas', datosfacturas());
    await replaceCollection(db, 'variaciones', variaciones());
    console.log(`Seed CI complete: ${count} records per collection in ${dbName}`);
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
