const { performance } = require("perf_hooks");
const DataLoader = require('dataloader');
const { writeMetricsJson } = require('../logs/logger');
const { dbFetchDuration } = require('../config/metrics');

// Función auxiliar para extraer los sub-campos solicitados por GraphQL (evita over-fetching en la BD)
function getRequestedSubFields(info, parentField) {
    try {
        const selections = info.fieldNodes[0].selectionSet.selections;
        const targetFieldNode = selections.find(s => s.name && s.name.value === parentField);
        if (!targetFieldNode) return null;

        // Busca dentro de { data { campo1 campo2 } } o selección directa
        const dataSelection = targetFieldNode.selectionSet?.selections.find(s => s.name && s.name.value === 'data');
        const fieldsToExtract = dataSelection ? dataSelection.selectionSet.selections : targetFieldNode.selectionSet.selections;

        const projection = {};
        fieldsToExtract.forEach(f => {
            if (f.name && f.name.value) {
                projection[f.name.value] = 1;
            }
        });
        return Object.keys(projection).length > 0 ? projection : null;
    } catch (e) {
        return null;
    }
}

const SCENARIO_PROJECTIONS = {
    clientes: { _id: 1, id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 },
    productos: { _id: 1, id: 1, nombre: 1, descripcion: 1, precio: 1, activo: 1, tieneVariaciones: 1 },
    facturas: { _id: 1, id: 1, _idCliente: 1, fecha: 1, activo: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 },
    datosfacturas: { _id: 1, id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 },
    variaciones: { _id: 1, id: 1, nombre: 1, descripcion: 1, activo: 1, default: 1, upc: 1, _idProducto: 1, precios: 1 },
};

async function fetchScenario(db, collectionName, projection, input) {
    const limit = input?.limit ?? 50;
    const offset = input?.offset ?? 0;
    const started = performance.now();
    const data = await db.collection(collectionName)
        .find({}, { projection })
        .sort({ id: 1, _id: 1 })
        .skip(offset)
        .limit(limit)
        .toArray();
    dbFetchDuration.labels({ api_type: 'graphql', operation: `scenario_${collectionName}` }).observe(performance.now() - started);
    return { data };
}

module.exports = {
    Query: {
        obtenerDataset: async (_, { input }, { db, request }, info) => {
            const inicio = performance.now();
            const limit = input?.limit ?? 100;
            const offset = input?.offset ?? 0;

            // Descubrir qué colecciones y qué campos exactos pidió el cliente
            let requestedTopFields = [];
            try {
                const selections = info.fieldNodes[0].selectionSet.selections;
                requestedTopFields = selections.map(s => s.name && s.name.value).filter(Boolean);
            } catch (e) {
                requestedTopFields = ['clientes', 'facturas', 'datosfacturas', 'productos', 'variaciones'];
            }

            // Solo consultamos a Mongo lo que se pidió
            const dbPromises = [];
            const collectionKeys = [];

            // Helper para evaluar si se pidió la colección
            const shouldFetch = (colName) => requestedTopFields.includes(colName);

            const dbStart = performance.now();

            // Clientes
            if (shouldFetch('clientes')) {
                const proj = getRequestedSubFields(info, 'clientes');
                dbPromises.push(db.collection("clientes").find({}, { projection: proj }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray());
                collectionKeys.push('clientes');
            } else {
                dbPromises.push(Promise.resolve([]));
                collectionKeys.push('clientes');
            }

            // Facturas
            if (shouldFetch('facturas')) {
                const proj = getRequestedSubFields(info, 'facturas');
                dbPromises.push(db.collection("facturas").find({}, { projection: proj }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray());
                collectionKeys.push('facturas');
            } else {
                dbPromises.push(Promise.resolve([]));
                collectionKeys.push('facturas');
            }

            // Datos Facturas
            if (shouldFetch('datosfacturas')) {
                const proj = getRequestedSubFields(info, 'datosfacturas');
                dbPromises.push(db.collection("datosfacturas").find({}, { projection: proj }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray());
                collectionKeys.push('datosfacturas');
            } else {
                dbPromises.push(Promise.resolve([]));
                collectionKeys.push('datosfacturas');
            }

            // Productos
            if (shouldFetch('productos')) {
                const proj = getRequestedSubFields(info, 'productos');
                dbPromises.push(db.collection("productos").find({}, { projection: proj }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray());
                collectionKeys.push('productos');
            } else {
                dbPromises.push(Promise.resolve([]));
                collectionKeys.push('productos');
            }

            // Variaciones
            if (shouldFetch('variaciones')) {
                const proj = getRequestedSubFields(info, 'variaciones');
                dbPromises.push(db.collection("variaciones").find({}, { projection: proj }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray());
                collectionKeys.push('variaciones');
            } else {
                dbPromises.push(Promise.resolve([]));
                collectionKeys.push('variaciones');
            }

            const results = await Promise.all(dbPromises);
            const dbEnd = performance.now();
            const dbFetchMs = dbEnd - dbStart;

            const clientes = results[collectionKeys.indexOf('clientes')];
            const facturas = results[collectionKeys.indexOf('facturas')];
            const datosfacturas = results[collectionKeys.indexOf('datosfacturas')];
            const productos = results[collectionKeys.indexOf('productos')];
            const variaciones = results[collectionKeys.indexOf('variaciones')];

            try {
                dbFetchDuration.labels({ api_type: 'graphql', operation: 'obtenerDataset' }).observe(dbFetchMs);
            } catch (e) {
                console.error('Error recording dbFetch metric:', e && e.message);
            }

            const fin = performance.now();
            const totalMs = fin - inicio;

            let serializeMs = 0;
            let payloadBytes = 0;
            try {
                const resultObj = {
                    tiempoMs: dbFetchMs,
                    clientes: { data: clientes },
                    facturas: { data: facturas },
                    datosfacturas: { data: datosfacturas },
                    productos: { data: productos },
                    variaciones: { data: variaciones }
                };
                const sStart = performance.now();
                const serialized = JSON.stringify(resultObj);
                const sEnd = performance.now();
                serializeMs = sEnd - sStart;
                payloadBytes = Buffer.byteLength(serialized);
            } catch (e) {
                serializeMs = 0;
                payloadBytes = 0;
            }

            try {
                writeMetricsJson({
                    request_id: request?.headers?.['x-request-id'] || null,
                    api_type: 'graphql',
                    operation: 'obtenerDataset',
                    limit,
                    offset,
                    requestedFields: requestedTopFields,
                    db_fetch_ms: Number(dbFetchMs.toFixed(2)),
                    total_ms: Number(totalMs.toFixed(2)),
                    timestamp: new Date().toISOString(),
                    returned_counts: {
                        clientes: clientes.length,
                        facturas: facturas.length,
                        datosfacturas: datosfacturas.length,
                        productos: productos.length,
                        variaciones: variaciones.length
                    },
                    serialize_ms: Number(serializeMs.toFixed(2)),
                    payload_bytes: Number(payloadBytes)
                });
            } catch (err) {
                console.error('Error writing JSON metrics:', err.message);
            }

            return {
                tiempoMs: dbFetchMs,
                clientes: { data: clientes },
                facturas: { data: facturas },
                datosfacturas: { data: datosfacturas },
                productos: { data: productos },
                variaciones: { data: variaciones }
            };
        },
        escenarioClientesCatalogo: async (_, { input }, { db }) => fetchScenario(db, 'clientes', SCENARIO_PROJECTIONS.clientes, input),
        escenarioProductosCatalogo: async (_, { input }, { db }) => fetchScenario(db, 'productos', SCENARIO_PROJECTIONS.productos, input),
        escenarioFacturasResumen: async (_, { input }, { db }) => fetchScenario(db, 'facturas', SCENARIO_PROJECTIONS.facturas, input),
        escenarioDatosFacturaResumen: async (_, { input }, { db }) => fetchScenario(db, 'datosfacturas', SCENARIO_PROJECTIONS.datosfacturas, input),
        escenarioVariacionesCatalogo: async (_, { input }, { db }) => fetchScenario(db, 'variaciones', SCENARIO_PROJECTIONS.variaciones, input),
        escenarioFacturaClienteDatos: async (_, { input }, context) =>
            module.exports.Query.escenarioFacturaClienteDatosConDataLoader(_, { input }, context),
        escenarioFacturaClienteDatosSinDataLoader: async (_, { input }, { db }) => {
            const limit = input?.limit ?? 50;
            const offset = input?.offset ?? 0;
            const started = performance.now();
            const facturas = await db.collection('facturas').find({}, { projection: { id: 1, _idCliente: 1, fecha: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 } }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray();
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
            dbFetchDuration.labels({ api_type: 'graphql', operation: 'factura_cliente_datos_sin_dataloader' }).observe(performance.now() - started);
            return { facturas, clientes, datosfacturas };
        },
        escenarioFacturaClienteDatosConDataLoader: async (_, { input }, { db, request }) => {
            const limit = input?.limit ?? 50;
            const offset = input?.offset ?? 0;
            const started = performance.now();
            const facturas = await db.collection('facturas').find({}, { projection: { id: 1, _idCliente: 1, fecha: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 } }).sort({ id: 1, _id: 1 }).skip(offset).limit(limit).toArray();
            const clientLoader = new DataLoader(async (keys) => {
                const rows = await db.collection('clientes').find({ id: { $in: keys } }, { projection: { id: 1, nombre: 1, apepat: 1, apemat: 1, correo: 1, rfc: 1, activo: 1 } }).toArray();
                const byKey = new Map(rows.map((row) => [String(row.id), row]));
                return keys.map((key) => byKey.get(String(key)) || null);
            });
            const dataLoader = new DataLoader(async (keys) => {
                const rows = await db.collection('datosfacturas').find({ _idFactura: { $in: keys.map((key) => String(key)) } }, { projection: { id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 } }).toArray();
                const byKey = new Map(keys.map((key) => [String(key), []]));
                for (const row of rows) {
                    const key = String(row._idFactura);
                    if (byKey.has(key)) byKey.get(key).push(row);
                }
                return keys.map((key) => byKey.get(String(key)) || []);
            });
            const [clientes, datosGroups] = await Promise.all([
                Promise.all(facturas.map((factura) => clientLoader.load(factura._idCliente))),
                Promise.all(facturas.map((factura) => dataLoader.load(factura.id))),
            ]);
            const datosfacturas = datosGroups.flat();
            dbFetchDuration.labels({ api_type: 'graphql', operation: 'factura_cliente_datos_dataloader' }).observe(performance.now() - started);
            void request;
            return { facturas, clientes: clientes.filter(Boolean), datosfacturas };
        },
        escenarioFacturaClienteDatosAggregation: async (_, { input }, { db }) => {
            const limit = input?.limit ?? 50;
            const offset = input?.offset ?? 0;
            const started = performance.now();
            const rows = await db.collection('facturas').aggregate([
                { $sort: { id: 1 } },
                { $skip: offset },
                { $limit: limit },
                { $project: { _id: 0, id: 1, _idCliente: 1, fecha: 1, subtotal: 1, descuento: 1, iva: 1, total: 1, serie: 1, folio: 1 } },
                { $lookup: { from: 'clientes', localField: '_idCliente', foreignField: 'id', as: 'clienteRows' } },
                { $lookup: { from: 'datosfacturas', let: { invoiceId: { $toString: '$id' } }, pipeline: [{ $match: { $expr: { $eq: [{ $toString: '$_idFactura' }, '$$invoiceId'] } } }, { $project: { _id: 0, id: 1, _idFactura: 1, producto: 1, cantidad_producto: 1, precio_unitario: 1, precio_total: 1, iva_unitario: 1, iva_total: 1, descuento: 1 } }], as: 'datosfacturasRows' } },
            ]).toArray();
            dbFetchDuration.labels({ api_type: 'graphql', operation: 'factura_cliente_datos_aggregation' }).observe(performance.now() - started);
            const facturas = rows.map(({ clienteRows, datosfacturasRows, ...factura }) => factura);
            const clientes = rows.flatMap((row) => row.clienteRows || []).map((row) => ({ id: row.id, nombre: row.nombre, apepat: row.apepat, apemat: row.apemat, correo: row.correo, rfc: row.rfc, activo: row.activo }));
            const datosfacturas = rows.flatMap((row) => row.datosfacturasRows || []);
            return { facturas, clientes, datosfacturas };
        },
    }
};