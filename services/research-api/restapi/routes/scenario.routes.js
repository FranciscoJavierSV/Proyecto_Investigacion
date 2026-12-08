const express = require('express');
const { performance } = require('node:perf_hooks');
const { getDB } = require('../../config/db');
const { dbFetchDuration } = require('../../config/metrics');

const router = express.Router();

const SCENARIOS = {
  'clientes-catalogo': {
    collection: 'clientes',
    resultKey: 'clientes',
    operation: 'clientes_catalogo',
    projection: { id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 },
  },
  'productos-catalogo': {
    collection: 'productos',
    resultKey: 'productos',
    operation: 'productos_catalogo',
    projection: { id: 1, nombre: 1, descripcion: 1, precio: 1, activo: 1, tieneVariaciones: 1 },
  },
  'facturas-resumen': {
    collection: 'facturas',
    resultKey: 'facturas',
    operation: 'facturas_resumen',
    projection: { id: 1, _idCliente: 1, fecha: 1, activo: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 },
  },
  'datos-factura-resumen': {
    collection: 'datosfacturas',
    resultKey: 'datosfacturas',
    operation: 'datosfacturas_resumen',
    projection: { id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 },
  },
  'variaciones-catalogo': {
    collection: 'variaciones',
    resultKey: 'variaciones',
    operation: 'variaciones_catalogo',
    projection: { id: 1, nombre: 1, descripcion: 1, activo: 1, default: 1, upc: 1, _idProducto: 1, precios: 1 },
  },
};

async function readInvoicePage(db, size, offset) {
  return db.collection('facturas')
    .find({}, { projection: { id: 1, _idCliente: 1, fecha: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 } })
    .sort({ id: 1, _id: 1 })
    .skip(offset)
    .limit(size)
    .toArray();
}

router.get('/factura-cliente-datos-multi-call', async (req, res) => {
  const size = req.query.size === undefined ? 50 : Math.max(0, Number.parseInt(req.query.size, 10) || 0);
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const startedAt = performance.now();
  try {
    const db = getDB();
    const facturas = await readInvoicePage(db, size, offset);
    const clientes = [];
    const datosfacturas = [];
    for (const factura of facturas) {
      const [cliente, datos] = await Promise.all([
        db.collection('clientes').findOne({ id: factura._idCliente }, { projection: { id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 } }),
        db.collection('datosfacturas').find({ _idFactura: String(factura.id) }, { projection: { id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 } }).toArray(),
      ]);
      if (cliente) clientes.push(cliente);
      datosfacturas.push(...datos);
    }
    dbFetchDuration.labels({ api_type: 'rest', operation: 'factura_cliente_datos_multi_call' }).observe(performance.now() - startedAt);
    return res.json({ scenario: 'rest-factura-cliente-datos-multi-call', size, offset, facturas, clientes, datosfacturas });
  } catch (error) { return res.status(500).json({ success: false, message: error.message }); }
});

router.get('/factura-cliente-datos-agregado', async (req, res) => {
  const size = req.query.size === undefined ? 50 : Math.max(0, Number.parseInt(req.query.size, 10) || 0);
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const startedAt = performance.now();
  try {
    const db = getDB();
    const facturas = await readInvoicePage(db, size, offset);
    const invoiceIds = facturas.map((factura) => factura.id).filter((value) => value !== undefined);
    const clientIds = facturas.map((factura) => factura._idCliente).filter((value) => value !== undefined);
    const [datosfacturas, clientes] = await Promise.all([
      db.collection('datosfacturas').find({ _idFactura: { $in: invoiceIds.map((id) => String(id)) } }, { projection: { id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 } }).toArray(),
      db.collection('clientes').find({ id: { $in: clientIds } }, { projection: { id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 } }).toArray(),
    ]);
    dbFetchDuration.labels({ api_type: 'rest', operation: 'factura_cliente_datos_agregado' }).observe(performance.now() - startedAt);
    return res.json({ scenario: 'rest-factura-cliente-datos-agregado', size, offset, facturas, clientes, datosfacturas });
  } catch (error) { return res.status(500).json({ success: false, message: error.message }); }
});

router.get('/factura-cliente-datos', async (req, res) => {
  const size = req.query.size === undefined ? 50 : Math.max(0, Number.parseInt(req.query.size, 10) || 0);
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const startedAt = performance.now();

  try {
    const db = getDB();
    const facturas = await db.collection('facturas')
      .find({}, { projection: { id: 1, _idCliente: 1, fecha: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 } })
      .sort({ id: 1, _id: 1 })
      .skip(offset)
      .limit(size)
      .toArray();

    const invoiceIds = facturas.map((factura) => factura.id).filter((value) => value !== undefined);
    const clientIds = facturas.map((factura) => factura._idCliente).filter((value) => value !== undefined);

    const [datos, clientes] = await Promise.all([
      db.collection('datosfacturas').find(
        { _idFactura: { $in: invoiceIds.map((id) => String(id)) } },
        { projection: { id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 } }
      ).toArray(),
      db.collection('clientes').find(
        { id: { $in: clientIds } },
        { projection: { id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 } }
      ).toArray(),
    ]);

    const dbFetchMs = performance.now() - startedAt;
    try {
      dbFetchDuration.labels({ api_type: 'rest', operation: 'factura_cliente_datos_agregado' }).observe(dbFetchMs);
    } catch {}

    return res.json({
      scenario: 'factura-cliente-datos',
      size,
      offset,
      responseTimeMs: dbFetchMs,
      facturas,
      clientes,
      datosfacturas: datos,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/:scenario', async (req, res) => {
  const scenario = SCENARIOS[req.params.scenario];
  if (!scenario) {
    return res.status(404).json({
      success: false,
      message: 'Escenario no reconocido',
      available: Object.keys(SCENARIOS),
    });
  }

  const size = req.query.size === undefined ? 50 : Math.max(0, Number.parseInt(req.query.size, 10) || 0);
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const startedAt = performance.now();

  try {
    const db = getDB();
    const records = await db.collection(scenario.collection)
      .find({}, { projection: scenario.projection })
      .sort({ id: 1, _id: 1 })
      .skip(offset)
      .limit(size)
      .toArray();
    const dbFetchMs = performance.now() - startedAt;

    try {
      dbFetchDuration.labels({ api_type: 'rest', operation: scenario.operation }).observe(dbFetchMs);
    } catch {}

    return res.json({
      scenario: req.params.scenario,
      size,
      offset,
      responseTimeMs: dbFetchMs,
      [scenario.resultKey]: records,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = { router, SCENARIOS };
