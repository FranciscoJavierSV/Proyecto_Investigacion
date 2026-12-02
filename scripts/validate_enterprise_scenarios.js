#!/usr/bin/env node

const { performance } = require('node:perf_hooks');

const researchHost = process.env.RESEARCH_HOST || 'localhost';
const researchPort = process.env.RESEARCH_PORT || '4001';
const baseUrl = (process.env.RESEARCH_BASE_URL || `http://${researchHost}:${researchPort}`).replace(/\/$/, '');
const size = Math.max(1, Number.parseInt(process.env.ENTERPRISE_SIZE || '10', 10));
const requests = Math.max(1, Number.parseInt(process.env.ENTERPRISE_REQUESTS || '10', 10));

const scenarios = {
  'clientes-catalogo': {
    title: 'Catálogo de clientes',
    rest: '/rest/scenarios/clientes-catalogo',
    gqlField: 'escenarioClientesCatalogo',
    resultField: 'clientes',
    queryFields: 'id nombre apepat apemat correo rfc activo',
  },
  'productos-catalogo': {
    title: 'Catálogo de productos',
    rest: '/rest/scenarios/productos-catalogo',
    gqlField: 'escenarioProductosCatalogo',
    resultField: 'productos',
    queryFields: 'id nombre descripcion precio activo tieneVariaciones',
  },
  'facturas-resumen': {
    title: 'Resumen de facturas',
    rest: '/rest/scenarios/facturas-resumen',
    gqlField: 'escenarioFacturasResumen',
    resultField: 'facturas',
    queryFields: 'id _idCliente fecha activo subtotal descuento iva total serie folio',
  },
  'datos-factura-resumen': {
    title: 'Detalle resumido de facturas',
    rest: '/rest/scenarios/datos-factura-resumen',
    gqlField: 'escenarioDatosFacturaResumen',
    resultField: 'datosfacturas',
    queryFields: 'id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento',
  },
  'variaciones-catalogo': {
    title: 'Catálogo de variaciones',
    rest: '/rest/scenarios/variaciones-catalogo',
    gqlField: 'escenarioVariacionesCatalogo',
    resultField: 'variaciones',
    queryFields: 'id nombre descripcion activo default upc _idProducto precios',
  },
  'factura-cliente-datos': {
    title: 'Factura, cliente y datos relacionados',
    rest: '/rest/scenarios/factura-cliente-datos',
    gqlField: 'escenarioFacturaClienteDatos',
    resultField: 'facturas',
    queryFields: 'id _idCliente fecha subtotal descuento iva total serie folio',
  },
};

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { response, text, json };
}

async function queryRest(scenario) {
  const started = performance.now();
  const result = await fetchJson(`${baseUrl}${scenario.rest}?size=${size}&offset=0`);
  const latencyMs = performance.now() - started;
  const resultKey = Object.keys(result.json || {}).find((key) => Array.isArray(result.json[key]) && key !== 'available');
  const relatedKeys = scenario.gqlField === 'escenarioFacturaClienteDatos'
    ? ['facturas', 'clientes', 'datosfacturas'].filter((key) => Array.isArray(result.json?.[key]))
    : [];
  const count = relatedKeys.length
    ? relatedKeys.reduce((total, key) => total + result.json[key].length, 0)
    : (resultKey ? result.json[resultKey].length : 0);
  return {
    ok: result.response.ok && (relatedKeys.length > 0 || Boolean(resultKey)),
    latencyMs,
    bytes: Buffer.byteLength(result.text),
    count,
    error: result.response.ok ? null : `HTTP ${result.response.status}: ${result.json?.message || 'sin detalle'}`,
  };
}

async function queryGraphQL(scenario) {
  const query = scenario.gqlField === 'escenarioFacturaClienteDatos'
    ? `query { ${scenario.gqlField}(input:{limit:${size},offset:0}) { facturas { id _idCliente fecha subtotal descuento iva total serie folio } clientes { id nombre apepat apemat correo rfc activo } datosfacturas { id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento } } }`
    : `query { ${scenario.gqlField}(input:{limit:${size},offset:0}) { data { ${scenario.queryFields} } } }`;
  const started = performance.now();
  const result = await fetchJson(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const latencyMs = performance.now() - started;
  const resultData = result.json?.data?.[scenario.gqlField];
  const gqlErrors = result.json?.errors?.map((item) => item.message).join('; ') || null;
  const count = scenario.gqlField === 'escenarioFacturaClienteDatos'
    ? ['facturas', 'clientes', 'datosfacturas'].reduce((total, key) => total + (Array.isArray(resultData?.[key]) ? resultData[key].length : 0), 0)
    : (Array.isArray(resultData?.data) ? resultData.data.length : 0);
  const shapeOk = scenario.gqlField === 'escenarioFacturaClienteDatos'
    ? Boolean(resultData && ['facturas', 'clientes', 'datosfacturas'].every((key) => Array.isArray(resultData[key])))
    : Array.isArray(resultData?.data);
  return {
    ok: result.response.ok && !gqlErrors && shapeOk,
    latencyMs,
    bytes: Buffer.byteLength(result.text),
    count,
    error: gqlErrors || (result.response.ok ? null : `HTTP ${result.response.status}`),
  };
}

function summarize(results) {
  const successful = results.filter((result) => result.ok);
  const latencies = successful.map((result) => result.latencyMs).sort((a, b) => a - b);
  const percentile = (value) => latencies.length
    ? latencies[Math.max(0, Math.ceil(latencies.length * value) - 1)]
    : 0;
  const avg = latencies.length
    ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length
    : 0;
  const avgBytes = successful.length
    ? successful.reduce((sum, result) => sum + result.bytes, 0) / successful.length
    : 0;
  return {
    successful: successful.length,
    failed: results.length - successful.length,
    avgLatencyMs: Number(avg.toFixed(2)),
    p95LatencyMs: Number(percentile(0.95).toFixed(2)),
    avgPayloadBytes: Math.round(avgBytes),
  };
}

async function runScenario(name, scenario) {
  const restResults = [];
  const graphqlResults = [];
  let mismatches = 0;

  let pairs = Promise.resolve();
  for (let index = 0; index < requests + 2; index++) {
    pairs = pairs.then(async () => {
      let rest;
      let graphql;
      if (Math.random() < 0.5) {
        rest = await queryRest(scenario);
        graphql = await queryGraphQL(scenario);
      } else {
        graphql = await queryGraphQL(scenario);
        rest = await queryRest(scenario);
      }

      if (index >= 2) {
        restResults.push(rest);
        graphqlResults.push(graphql);
        if (rest.ok && graphql.ok && rest.count !== graphql.count) mismatches++;
      }
    });
  }
  await pairs;

  return {
    name,
    title: scenario.title,
    rest: summarize(restResults),
    graphql: summarize(graphqlResults),
    countMismatches: mismatches,
  };
}

async function main() {
  console.log(`Validación de escenarios empresariales`);
  console.log(`Target: ${baseUrl}`);
  console.log(`Size: ${size}; muestras por protocolo: ${requests}`);

  const health = await fetchJson(`${baseUrl}/metrics`);
  if (!health.response.ok) {
    console.error(`No se pudo alcanzar Research API en ${baseUrl}: HTTP ${health.response.status}`);
    process.exitCode = 1;
    return;
  }

  const reports = [];
  let scenarioSequence = Promise.resolve();
  for (const [name, scenario] of Object.entries(scenarios)) {
    scenarioSequence = scenarioSequence.then(async () => {
      const report = await runScenario(name, scenario);
      reports.push(report);
      const restOk = report.rest.failed === 0;
      const graphqlOk = report.graphql.failed === 0;
      const countOk = report.countMismatches === 0;
      console.log(`- ${report.title}: REST ${restOk ? 'OK' : 'ERROR'}, GraphQL ${graphqlOk ? 'OK' : 'ERROR'}, registros ${countOk ? 'iguales' : 'DISTINTOS'}`);
    });
  }
  await scenarioSequence;

  const failed = reports.filter((report) =>
    report.rest.failed > 0 || report.graphql.failed > 0 || report.countMismatches > 0
  );

  console.log('\nResumen JSON:');
  console.log(JSON.stringify({ target: baseUrl, size, requests, reports }, null, 2));

  if (failed.length > 0) {
    console.error(`\nValidación incompleta: ${failed.length} escenario(s) fallaron.`);
    process.exitCode = 1;
  } else {
    console.log('\nValidación completada: los cinco escenarios respondieron y devolvieron el mismo número de registros.');
  }
}

main().catch((error) => {
  console.error('Error ejecutando validación:', error);
  process.exitCode = 1;
});
