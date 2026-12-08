#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');

const SCENARIOS = {
  'clientes-catalogo': {
    title: 'Catálogo de clientes',
    restPath: '/rest/scenarios/clientes-catalogo',
    graphqlField: 'escenarioClientesCatalogo',
    graphqlQuery: `query { escenarioClientesCatalogo(input: { limit: SIZE, offset: OFFSET }) { data { _id id nombre apepat apemat correo rfc activo } } }`,
  },
  'productos-catalogo': {
    title: 'Catálogo de productos',
    restPath: '/rest/scenarios/productos-catalogo',
    graphqlField: 'escenarioProductosCatalogo',
    graphqlQuery: `query { escenarioProductosCatalogo(input: { limit: SIZE, offset: OFFSET }) { data { _id id nombre descripcion precio activo tieneVariaciones } } }`,
  },
  'facturas-resumen': {
    title: 'Resumen de facturas',
    restPath: '/rest/scenarios/facturas-resumen',
    graphqlField: 'escenarioFacturasResumen',
    graphqlQuery: `query { escenarioFacturasResumen(input: { limit: SIZE, offset: OFFSET }) { data { _id id _idCliente fecha activo subtotal descuento iva total serie folio } } }`,
  },
  'datos-factura-resumen': {
    title: 'Detalle resumido de facturas',
    restPath: '/rest/scenarios/datos-factura-resumen',
    graphqlField: 'escenarioDatosFacturaResumen',
    graphqlQuery: `query { escenarioDatosFacturaResumen(input: { limit: SIZE, offset: OFFSET }) { data { _id id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento } } }`,
  },
  'variaciones-catalogo': {
    title: 'Catálogo de variaciones',
    restPath: '/rest/scenarios/variaciones-catalogo',
    graphqlField: 'escenarioVariacionesCatalogo',
    graphqlQuery: `query { escenarioVariacionesCatalogo(input: { limit: SIZE, offset: OFFSET }) { data { _id id nombre descripcion activo default upc _idProducto precios } } }`,
  },
  'factura-cliente-datos': {
    title: 'Factura, cliente y datos relacionados',
    restPath: '/rest/scenarios/factura-cliente-datos-multi-call',
    graphqlField: 'escenarioFacturaClienteDatosSinDataLoader',
    graphqlQuery: `query { escenarioFacturaClienteDatosSinDataLoader(input: { limit: SIZE, offset: OFFSET }) { facturas { id _idCliente fecha subtotal descuento iva total serie folio } clientes { _id id nombre apepat apemat correo rfc activo } datosfacturas { _id id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento } } }`,
  },
};

function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    scenario: 'clientes-catalogo',
    requests: 1000,
    warmup: 3,
    size: 50,
    offset: 0,
    baseUrl: process.env.RESEARCH_BASE_URL || 'http://localhost:4001',
    repetitions: 5,
    workers: 10,
    variant: 'all',
  };

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--scenario' || arg === '-e') options.scenario = args[++index];
    else if (arg === '--requests' || arg === '-n') options.requests = Number.parseInt(args[++index], 10);
    else if (arg === '--warmup') options.warmup = Number.parseInt(args[++index], 10);
    else if (arg === '--repetitions') options.repetitions = Number.parseInt(args[++index], 10);
    else if (arg === '--workers') options.workers = Number.parseInt(args[++index], 10);
    else if (arg === '--size' || arg === '-s') options.size = Number.parseInt(args[++index], 10);
    else if (arg === '--offset' || arg === '-o') options.offset = Number.parseInt(args[++index], 10);
    else if (arg === '--host') options.baseUrl = `http://${args[++index]}`;
    else if (arg === '--variant') options.variant = args[++index];
    else if (arg === '--help' || arg === '-h') options.help = true;
  }

  options.requests = Number.isFinite(options.requests) ? Math.max(100, options.requests) : 1000;
  options.warmup = Number.isFinite(options.warmup) ? Math.max(0, options.warmup) : 3;
  options.size = Number.isFinite(options.size) ? Math.max(1, options.size) : 50;
  options.offset = Number.isFinite(options.offset) ? Math.max(0, options.offset) : 0;
  options.repetitions = Number.isFinite(options.repetitions) ? Math.max(5, options.repetitions) : 5;
  options.workers = Number.isFinite(options.workers) ? Math.max(1, options.workers) : 10;
  options.baseUrl = options.baseUrl.replace(/\/$/, '');
  return options;
}

function printHelp() {
  console.log(`
Uso:
  node scripts/enterprise_scenarios.js [opciones]

Opciones:
  -e, --scenario  clientes-catalogo | productos-catalogo | facturas-resumen |
                  datos-factura-resumen | variaciones-catalogo
  -n, --requests  Solicitudes medibles por repetición/protocolo (default 1000)
  --warmup        Parejas de calentamiento excluidas (default 3)
  -s, --size      Registros por consulta (default 50)
  -o, --offset    Desplazamiento (default 0)
`);
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * ratio) - 1);
  return sorted[index];
}

function summarize(results) {
  const successful = results.filter((result) => result.success);
  const latencies = successful.map((result) => result.latencyMs);
  const payloads = successful.map((result) => result.bytes);
  const sorted = [...latencies].sort((a, b) => a - b);
  const average = latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : 0;
  const variance = latencies.length ? latencies.reduce((sum, value) => sum + (value - average) ** 2, 0) / latencies.length : 0;
  return {
    requests: results.length,
    requestsPerRepetition: results.length,
    successful: successful.length,
    errors: results.length - successful.length,
    medianMs: percentile(latencies, .50),
    averageMs: average,
    standardDeviationMs: Math.sqrt(variance),
    minMs: sorted[0] || 0,
    maxMs: sorted[sorted.length - 1] || 0,
    avgMs: average,
    p50Ms: percentile(latencies, .50),
    p95Ms: percentile(latencies, .95),
    p99Ms: percentile(latencies, .99),
    avgPayloadBytes: payloads.length ? payloads.reduce((sum, value) => sum + value, 0) / payloads.length : 0,
  };
}

async function executeRest(baseUrl, scenario, size, offset) {
  const started = performance.now();
  try {
    const response = await fetch(`${baseUrl}${scenario.restPath}?size=${size}&offset=${offset}`);
    const text = await response.text();
    const latencyMs = performance.now() - started;
    const payload = JSON.parse(text);
    const resultKey = Object.keys(payload).find((key) => Array.isArray(payload[key]) && key !== 'available');
    const relatedKeys = ['facturas', 'clientes', 'datosfacturas'].filter((key) => Array.isArray(payload[key]));
    const count = relatedKeys.length
      ? relatedKeys.reduce((total, key) => total + payload[key].length, 0)
      : (resultKey ? payload[resultKey].length : 0);
    const rows = relatedKeys.length
      ? relatedKeys.flatMap((key) => payload[key] || [])
      : (payload[resultKey] || []);
    const ids = rows.map((item) => item._id || item.id).filter((value) => value !== undefined && value !== null).map((value) => String(value));
    return { success: response.ok && Boolean(resultKey), latencyMs, bytes: Buffer.byteLength(text), count, ids, status: response.status, error: payload.message || null };
  } catch (error) {
    return { success: false, latencyMs: performance.now() - started, bytes: 0, count: 0, error: error.message };
  }
}

async function executeGraphQL(baseUrl, scenario, size, offset) {
  const query = scenario.graphqlQuery
    .replace('SIZE', String(size))
    .replace('OFFSET', String(offset));
  const started = performance.now();
  try {
    const response = await fetch(`${baseUrl}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const text = await response.text();
    const latencyMs = performance.now() - started;
    const payload = JSON.parse(text);
    const result = payload.data?.[scenario.graphqlField];
    const count = scenario.graphqlField === 'escenarioFacturaClienteDatos'
      ? ['facturas', 'clientes', 'datosfacturas'].reduce((total, key) => total + (Array.isArray(result?.[key]) ? result[key].length : 0), 0)
      : (Array.isArray(result?.data) ? result.data.length : 0);
    const rows = scenario.graphqlField === 'escenarioFacturaClienteDatos'
      ? []
      : (Array.isArray(result?.data) ? result.data : []);
    const ids = rows.map((item) => item._id || item.id).filter((value) => value !== undefined && value !== null).map((value) => String(value));
    return {
      success: response.ok && !payload.errors?.length && Boolean(result),
      latencyMs,
      bytes: Buffer.byteLength(text),
      count,
      ids,
      status: response.status,
      error: payload.errors?.map((item) => item.message).join('; ') || null,
    };
  } catch (error) {
    return { success: false, latencyMs: performance.now() - started, bytes: 0, count: 0, error: error.message };
  }
}

async function main() {
  const options = parseArgs();
  if (options.help) return printHelp();

  const scenario = SCENARIOS[options.scenario];
  if (!scenario) {
    console.error(`Escenario desconocido: ${options.scenario}`);
    printHelp();
    process.exitCode = 1;
    return;
  }

  const restResults = [];
  const graphqlResults = [];
  let countMismatch = 0;

  console.log(`Escenario empresarial: ${scenario.title}`);
  console.log(`Tamaño por respuesta: ${options.size}; offset: ${options.offset}`);
  console.log(`Base: ${options.baseUrl}; muestras: ${options.requests}; warm-up excluido: ${options.warmup}`);

  const runId = `enterprise-${Date.now()}`;
  const repetitionRows = [];
  for (let repetition = 1; repetition <= options.repetitions; repetition++) {
    const restRep = [];
    const graphqlRep = [];
    for (let i = 0; i < options.warmup; i++) {
      await executeRest(options.baseUrl, scenario, options.size, options.offset);
      await executeGraphQL(options.baseUrl, scenario, options.size, options.offset);
    }
    for (let completed = 0; completed < options.requests; completed += options.workers) {
      const batch = Math.min(options.workers, options.requests - completed);
      const pairs = await Promise.all(Array.from({ length: batch }, async () => {
        if (Math.random() < .5) return { rest: await executeRest(options.baseUrl, scenario, options.size, options.offset), graphql: await executeGraphQL(options.baseUrl, scenario, options.size, options.offset) };
        return { graphql: await executeGraphQL(options.baseUrl, scenario, options.size, options.offset), rest: await executeRest(options.baseUrl, scenario, options.size, options.offset) };
      }));
      for (const pair of pairs) { restRep.push(pair.rest); graphqlRep.push(pair.graphql); restResults.push(pair.rest); graphqlResults.push(pair.graphql); }
    }
    for (let index = 0; index < restRep.length; index++) {
      const restIds = restRep[index].ids || [];
      const graphqlIds = graphqlRep[index]?.ids || [];
      if (restRep[index].success && graphqlRep[index]?.success && JSON.stringify(restIds) !== JSON.stringify(graphqlIds)) countMismatch++;
    }
    repetitionRows.push({ run_id: runId, repetition, workers: options.workers, requestsPerRepetition: options.requests, rest: summarize(restRep), graphql: summarize(graphqlRep) });
  }

  const rest = summarize(restResults);
  const graphql = summarize(graphqlResults);

  console.table([
    { protocol: 'REST', escenario: options.scenario, ...rest },
    { protocol: 'GraphQL', escenario: options.scenario, ...graphql },
  ]);
  console.log(`Pares con distinta cantidad de registros: ${countMismatch}`);

  const report = {
    scenario: options.scenario,
    title: scenario.title,
    stack: 'node',
    platform: 'docker-compose',
    runId,
    baseUrl: options.baseUrl,
    size: options.size,
    offset: options.offset,
    warmupExcluded: options.warmup,
    repetitions: options.repetitions,
    workers: options.workers,
    requestsPerRepetition: options.requests,
    totalRequests: options.repetitions * options.requests * 2,
    mongo_location: 'remote',
    measuredRequestsPerProtocol: options.requests,
    generatedAt: new Date().toISOString(),
    host: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      cpus: os.cpus().length,
      hostname: os.hostname(),
    },
    docker: {
      apiCpuLimit: '2.0',
      apiMemoryLimit: '1g',
    },
    methodology: 'Same projection, pagination, offset, record count and sequential paired requests; REST and GraphQL measured independently',
    countMismatch,
    repetitionRows,
    rest,
    graphql,
  };

  const logsDir = path.resolve(__dirname, '..', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const outputFile = path.join(logsDir, 'enterprise_results.json');
  fs.writeFileSync(outputFile, JSON.stringify(report, null, 2) + '\n');
  console.log('\nJSON report:');
  console.log(JSON.stringify(report, null, 2));
  console.log(`\nJSON saved to ${outputFile}`);
}

main().catch((error) => {
  console.error('Benchmark empresarial falló:', error);
  process.exitCode = 1;
});
