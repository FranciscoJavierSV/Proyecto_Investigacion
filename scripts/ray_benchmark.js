#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const args = process.argv.slice(2);
const opt = (name, defaultValue) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : defaultValue;
};

const baseUrl = opt('--url', 'http://127.0.0.1:8000').replace(/\/$/, '');
const scenario = opt('--scenario', 'clientes-catalogo');
const repetitions = Math.max(1, Number.parseInt(opt('--repetitions', '5'), 10));
const warmup = Math.max(0, Number.parseInt(opt('--warmup', '5'), 10));
const requestsPerRepetition = Math.max(1, Number.parseInt(opt('--requests-per-repetition', '100'), 10));
const workers = Math.max(1, Number.parseInt(opt('--workers', '10'), 10));
const size = Math.max(1, Number.parseInt(opt('--size', '10'), 10));
const offset = Math.max(0, Number.parseInt(opt('--offset', '0'), 10));

const routes = {
  'clientes-catalogo': ['escenarioClientesCatalogo', 'id nombre apepat apemat correo rfc activo'],
  'productos-catalogo': ['escenarioProductosCatalogo', 'id nombre descripcion precio activo tieneVariaciones'],
  'facturas-resumen': ['escenarioFacturasResumen', 'id _idCliente fecha activo subtotal descuento iva total serie folio'],
  'datos-factura-resumen': ['escenarioDatosFacturaResumen', 'id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento'],
  'variaciones-catalogo': ['escenarioVariacionesCatalogo', 'id nombre descripcion activo default upc _idProducto precios'],
};

if (!routes[scenario]) throw new Error(`Escenario Ray no soportado: ${scenario}`);

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];
}

function stats(values) {
  if (!values.length) return { medianMs: 0, averageMs: 0, standardDeviationMs: 0, minMs: 0, maxMs: 0, p95Ms: 0, p99Ms: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
  return {
    medianMs: sorted.length % 2 ? sorted[Math.floor(sorted.length / 2)] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2,
    averageMs: average,
    standardDeviationMs: Math.sqrt(variance),
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    p95Ms: percentile(values, 0.95),
    p99Ms: percentile(values, 0.99),
  };
}

async function execute(protocol) {
  const started = performance.now();
  let response;
  let text = '';
  try {
    if (protocol === 'REST') {
      response = await fetch(`${baseUrl}/research/rest/scenarios/${scenario}?size=${size}&offset=${offset}`);
    } else {
      const [field, fields] = routes[scenario];
      const query = `query { ${field}(input:{limit:${size},offset:${offset}}) { data { ${fields} } } }`;
      response = await fetch(`${baseUrl}/research/graphql/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
      });
    }
    text = await response.text();
    if (!response.ok) return { latencyMs: performance.now() - started, bytes: Buffer.byteLength(text), status: response.status, error: `HTTP ${response.status}` };
    const payload = JSON.parse(text);
    if (payload.errors?.length) return { latencyMs: performance.now() - started, bytes: Buffer.byteLength(text), status: response.status, error: payload.errors.map(error => error.message).join('; ') };
    return { latencyMs: performance.now() - started, bytes: Buffer.byteLength(text), status: response.status, error: null };
  } catch (error) {
    const cause = error.cause ? `${error.message}; cause=${error.cause.code || error.cause.message || error.cause}` : error.message;
    return { latencyMs: performance.now() - started, bytes: 0, status: 0, error: cause };
  }
}

async function round(protocol) {
  const results = [];
  for (let completed = 0; completed < requestsPerRepetition; completed += workers) {
    const batch = Math.min(workers, requestsPerRepetition - completed);
    results.push(...await Promise.all(Array.from({ length: batch }, () => execute(protocol))));
  }
  return results;
}

async function main() {
  const rows = [];
  const failures = [];
  for (const protocol of ['REST', 'GraphQL']) {
    for (let warmupIndex = 0; warmupIndex < warmup; warmupIndex++) await round(protocol);
    for (let repetition = 1; repetition <= repetitions; repetition++) {
      const started = performance.now();
      const results = await round(protocol);
      const elapsed = (performance.now() - started) / 1000;
      const failed = results.filter(result => result.error);
      if (failed.length) failures.push({ protocol, repetition, errors: failed.length, firstError: failed[0].error });
      const latencies = results.map(result => result.latencyMs);
      rows.push({
        scenario, protocol, stack: 'ray', platform: 'docker-compose',
        mongo_location: 'remote', repetition, requests_per_repetition: requestsPerRepetition,
        workers, size, offset, latencyMs: latencies.reduce((sum, value) => sum + value, 0) / latencies.length,
        ...stats(latencies), bytes: results.reduce((sum, result) => sum + result.bytes, 0),
        requests: results.length, throughput: results.length / elapsed,
        cpuPercent: null, memoryBytes: null, mongoMs: null,
        errors: failed.length,
        conditions: { mongoCache: 'warm-required', ingestion: 'stopped-required', indexes: 'required' },
      });
    }
  }
  if (failures.length) throw new Error(`Ray benchmark failed: ${JSON.stringify(failures.slice(0, 10))}`);

  const dir = path.resolve(__dirname, '..', 'logs', 'ray-docker');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${scenario}.json`), JSON.stringify({
    run_id: `ray-${Date.now()}`, repetitions: rows,
    requests_per_repetition: requestsPerRepetition, workers, size,
  }, null, 2) + '\n');
  console.log(`Ray benchmark saved: ${dir}/${scenario}.json`);
}

main().catch(error => { console.error(error.stack || error); process.exit(1); });
