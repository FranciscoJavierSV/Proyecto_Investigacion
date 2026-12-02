#!/usr/bin/env node
/** Reproducible benchmark runner. It never seeds or mutates real data except marked write scenarios. */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const stack = opt('--stack', process.env.BENCHMARK_STACK || 'node');
const platform = opt('--platform', process.env.BENCHMARK_PLATFORM || 'local');
const baseUrl = (opt('--url', process.env.RESEARCH_BASE_URL || 'http://localhost:4001')).replace(/\/$/, '');
const repetitions = Math.max(5, Number.parseInt(opt('--repetitions', process.env.BENCHMARK_REPETITIONS || '5'), 10));
const warmup = Math.max(1, Number.parseInt(opt('--warmup', '5'), 10));
const requestsPerRepetition = Math.max(100, Number.parseInt(opt('--requests-per-repetition', process.env.BENCHMARK_REQUESTS_PER_REPETITION || '1000'), 10));
const size = Math.max(1, Number.parseInt(opt('--size', process.env.BENCHMARK_SIZE || '50'), 10));
const offset = Math.max(0, Number.parseInt(opt('--offset', '0'), 10));
const workers = (opt('--workers', process.env.BENCHMARK_WORKERS || '1,5,10')).split(',').map(v => Number.parseInt(v, 10)).filter(v => Number.isFinite(v) && v > 0);
const writeEnabled = opt('--allow-write', 'false') === 'true';
const metadataArg = opt('--mongo-metadata', process.env.MONGO_METADATA_FILE || 'logs/mongo_metadata.json');
const runId = opt('--run-id', `local-${Date.now()}`);

const scenarios = {
  'clientes-catalogo': ['/rest/scenarios/clientes-catalogo', 'escenarioClientesCatalogo', 'data'],
  'productos-catalogo': ['/rest/scenarios/productos-catalogo', 'escenarioProductosCatalogo', 'data'],
  'facturas-resumen': ['/rest/scenarios/facturas-resumen', 'escenarioFacturasResumen', 'data'],
  'datos-factura-resumen': ['/rest/scenarios/datos-factura-resumen', 'escenarioDatosFacturaResumen', 'data'],
  'variaciones-catalogo': ['/rest/scenarios/variaciones-catalogo', 'escenarioVariacionesCatalogo', 'data'],
  'factura-cliente-datos': ['/rest/scenarios/factura-cliente-datos-agregado', 'escenarioFacturaClienteDatosConDataLoader', 'facturas'],
};
const only = opt('--scenario', '');
const selected = only ? [only] : Object.keys(scenarios);
const percentile = (values, p) => { if (!values.length) return 0; const s=[...values].sort((a,b)=>a-b); return s[Math.max(0, Math.ceil(s.length*p)-1)]; };

async function request(protocol, scenarioName) {
  const [restPath, graphqlField] = scenarios[scenarioName];
  const started = performance.now();
  let response, bytes = 0, status = 0, error = null;
  try {
    if (protocol.startsWith('REST')) {
      let variantPath = restPath;
      if (scenarioName === 'factura-cliente-datos') {
        variantPath = protocol === 'REST-multi-call'
          ? '/rest/scenarios/factura-cliente-datos-multi-call'
          : '/rest/scenarios/factura-cliente-datos-agregado';
      }
      response = await fetch(`${baseUrl}${variantPath}?size=${size}&offset=${offset}`);
    } else {
      let field = graphqlField;
      if (scenarioName.startsWith('factura-cliente-datos')) {
        field = protocol === 'GraphQL-sin-DataLoader' ? 'escenarioFacturaClienteDatosSinDataLoader' : protocol === 'GraphQL-con-DataLoader' ? 'escenarioFacturaClienteDatosConDataLoader' : 'escenarioFacturaClienteDatosAggregation';
      }
      const selection = scenarioName.startsWith('factura-cliente-datos')
        ? `facturas { id _idCliente fecha subtotal descuento iva total serie folio } clientes { id nombre apepat apemat correo rfc activo } datosfacturas { id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento }`
        : `data { id nombre apepat apemat correo rfc activo precio descripcion subtotal descuento iva total serie folio cantidad_producto precio_unitario precio_total iva_unitario iva_total producto _idCliente _idFactura upc _idProducto tieneVariaciones }`;
      const query = `query { ${field}(input:{limit:${size},offset:${offset}}) { ${selection} } }`;
      response = await fetch(`${baseUrl}/graphql`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query})});
    }
    const text = await response.text();
    bytes = Buffer.byteLength(text); status = response.status;
    const payload = JSON.parse(text);
    if (!response.ok || payload.errors?.length) error = payload.errors?.map(e=>e.message).join('; ') || payload.message || `HTTP ${status}`;
  } catch (e) { error = e.message; }
  return {latencyMs:performance.now()-started, bytes, status, error};
}

async function oneRound(protocol, scenarioName, concurrency) {
  const results = [];
  for (let completed = 0; completed < requestsPerRepetition; completed += concurrency) {
    const batch = Math.min(concurrency, requestsPerRepetition - completed);
    results.push(...await Promise.all(Array.from({length: batch}, () => request(protocol, scenarioName))));
  }
  return results;
}

function loadMongoMetadata() {
  const metadataPath = path.resolve(root, metadataArg);
  if (!fs.existsSync(metadataPath)) return { mongo_location: 'remote', host: null, port: null, dbName: null };
  try {
    const m = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    return { mongo_location: 'remote', host: m.host || null, port: m.port || null, dbName: m.dbName || null, mongo_metadata: m };
  } catch (_) { return { mongo_location: 'remote', host: null, port: null, dbName: null }; }
}

async function main() {
  const conditions = {mongoCache:'warm-required',ingestion:'stopped-required',indexes:'required',writeScenario:writeEnabled?'enabled-marked':'disabled'};
  const rows=[];
  const mongoMetadata = loadMongoMetadata();
  for (const scenarioName of selected) {
    if (!scenarios[scenarioName]) throw new Error(`Escenario desconocido: ${scenarioName}`);
    for (const workerCount of workers) {
      for (const protocol of (scenarioName.startsWith('factura-cliente-datos') ? ['REST-multi-call','REST-agregado','GraphQL-sin-DataLoader','GraphQL-con-DataLoader','GraphQL-aggregation'] : ['REST','GraphQL'])) {
        for (let i=0;i<warmup;i++) await oneRound(protocol,scenarioName,workerCount);
        for (let repetition=1;repetition<=repetitions;repetition++) {
          const started=performance.now();
          const results=await oneRound(protocol,scenarioName,workerCount);
          const elapsed=(performance.now()-started)/1000;
          const latencies=results.map(r=>r.latencyMs);
          const successful=results.filter(r=>!r.error);
          const errors=results.length-successful.length;
          const bytes=results.reduce((n,r)=>n+r.bytes,0);
          rows.push({
            timestamp:new Date().toISOString(),run_id:runId,scenario:scenarioName,protocol,stack,platform,mongo_location:'remote',...mongoMetadata,repetition,requests_per_repetition:requestsPerRepetition,workers:workerCount,totalRequests:requestsPerRepetition,
            size,offset,latencyMs:latencies.reduce((a,b)=>a+b,0)/latencies.length,p95Ms:percentile(latencies,.95),p99Ms:percentile(latencies,.99),
            bytes,requests:results.length,throughput:results.length/elapsed,cpuPercent:null,memoryBytes:null,mongoMs:null,
            errors,conditions,hostname:os.hostname(),nodeVersion:process.version
          });
        }
      }
    }
  }
  const summary = {};
  for (const scenarioName of selected) {
    for (const workerCount of workers) {
      for (const protocol of (scenarioName.startsWith('factura-cliente-datos') ? ['REST-multi-call','REST-agregado','GraphQL-sin-DataLoader','GraphQL-con-DataLoader','GraphQL-aggregation'] : ['REST','GraphQL'])) {
        const group = rows.filter(r => r.scenario === scenarioName && r.workers === workerCount && r.protocol === protocol);
        const latencies = group.map(r => r.latencyMs);
        const sorted = [...latencies].sort((a,b) => a-b);
        const average = latencies.length ? latencies.reduce((a,b) => a+b, 0) / latencies.length : 0;
        const variance = latencies.length ? latencies.reduce((a,b) => a+(b-average)**2, 0) / latencies.length : 0;
        const median = !sorted.length ? 0 : (sorted.length % 2 ? sorted[Math.floor(sorted.length/2)] : (sorted[sorted.length/2-1]+sorted[sorted.length/2])/2);
        const key = `${scenarioName}|${protocol}|${workerCount}`;
        summary[key] = { run_id: runId, repetitions: group.length, workers: workerCount, requestsPerRepetition, totalRequests: group.length * requestsPerRepetition, medianMs: median, averageMs: average, standardDeviationMs: Math.sqrt(variance), minMs: sorted[0] || 0, maxMs: sorted[sorted.length-1] || 0, p95Ms: percentile(sorted,.95), p99Ms: percentile(sorted,.99), p99Reliable: group.length >= 100, p99Note: group.length >= 100 ? 'p99 descriptivo con suficientes repeticiones' : 'p99 no fiable con pocas repeticiones', mongo_location: 'remote', host: mongoMetadata.host, port: mongoMetadata.port, dbName: mongoMetadata.dbName };
      }
    }
  }
  const outDir=path.join(root,'logs',`benchmark-${stack}-${platform}`); fs.mkdirSync(outDir,{recursive:true});
  const base=path.join(outDir,`repetitions.json`); fs.writeFileSync(base,JSON.stringify({run_id:runId,repetitions:rows,requests_per_repetition:requestsPerRepetition,workers,summary,mongo_location:'remote',mongo:mongoMetadata},null,2)+'\n');
  const csvHeaders=['timestamp','scenario','protocol','stack','platform','repetition','workers','size','offset','latencyMs','p95Ms','p99Ms','bytes','requests','throughput','cpuPercent','memoryBytes','mongoMs','errors','conditions'];
  const esc=v=>`"${String(v===undefined||v===null?'':typeof v==='object'?JSON.stringify(v):v).replace(/"/g,'""')}"`;
  fs.writeFileSync(path.join(outDir,'repetitions.csv'),csvHeaders.join(',')+'\n'+rows.map(r=>csvHeaders.map(h=>esc(r[h])).join(',')).join('\n')+'\n');
  fs.writeFileSync(path.join(outDir,'summary.md'),`# Benchmark ${stack} / ${platform}\n\n- URL: ${baseUrl}\n- Repeticiones: ${repetitions}\n- Warmup por ronda: ${warmup}
- Solicitudes por repetición: ${requestsPerRepetition}\n- Concurrencia: ${workers.join(',')}\n- Tamaño: ${size}\n- Offset: ${offset}\n- Condiciones: ingesta detenida, índices creados, caché Mongo calentada\n- Escrituras marcadas: ${writeEnabled?'habilitadas':'deshabilitadas'}\n\nFilas JSON/CSV: \`${base}\`, \`repetitions.csv\`\n`);
  console.log(JSON.stringify({stack,platform,rows:rows.length,output:outDir},null,2));
}
main().catch(e=>{console.error(e.stack||e);process.exit(1)});
