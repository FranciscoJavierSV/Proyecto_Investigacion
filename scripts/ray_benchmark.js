#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const args = process.argv.slice(2);
const opt=(n,d)=>{const i=args.indexOf(n);return i>=0&&args[i+1]?args[i+1]:d};
const baseUrl=(opt('--url','http://localhost:8000')).replace(/\/$/, '');
const scenario=opt('--scenario','clientes-catalogo');
const repetitions=Math.max(1,Number.parseInt(opt('--repetitions','5'),10));
const warmup=Math.max(0,Number.parseInt(opt('--warmup','5'),10));
const requestsPerRepetition=Math.max(1,Number.parseInt(opt('--requests-per-repetition','1000'),10));
const workers=Math.max(1,Number.parseInt(opt('--workers','10'),10));
const size=Math.max(1,Number.parseInt(opt('--size','50'),10));
const offset=Math.max(0,Number.parseInt(opt('--offset','0'),10));
const routes={
 'clientes-catalogo':['clientes-catalogo','escenarioClientesCatalogo'],
 'productos-catalogo':['productos-catalogo','escenarioProductosCatalogo'],
 'facturas-resumen':['facturas-resumen','escenarioFacturasResumen'],
 'datos-factura-resumen':['datos-factura-resumen','escenarioDatosFacturaResumen'],
 'variaciones-catalogo':['variaciones-catalogo','escenarioVariacionesCatalogo'],
 'factura-cliente-datos':['factura-cliente-datos','escenarioFacturaClienteDatosConDataLoader']
};
if(!routes[scenario]) throw new Error(`Escenario Ray no soportado: ${scenario}`);
const percentile=(a,p)=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.max(0,Math.ceil(s.length*p)-1)]:0};
async function execute(protocol){const start=performance.now();let response,text,status,error=null;try{if(protocol==='REST-multi-call'||protocol==='REST-agregado'){const restVariant=protocol==='REST-multi-call'?'factura-cliente-datos-multi-call':'factura-cliente-datos-agregado';const restPath=scenario==='factura-cliente-datos'?`/research/rest/scenarios/${restVariant}`:`/research/rest/scenarios/${scenario}`;response=await fetch(`${baseUrl}${restPath}?size=${size}&offset=${offset}`)}else{let field=routes[scenario][1];if(scenario==='factura-cliente-datos'){field=protocol==='GraphQL-sin-DataLoader'?'escenarioFacturaClienteDatosSinDataLoader':protocol==='GraphQL-con-DataLoader'?'escenarioFacturaClienteDatosConDataLoader':'escenarioFacturaClienteDatosAggregation'}const query=scenario==='factura-cliente-datos'?`query { ${field}(input:{limit:${size},offset:${offset}}) { facturas { id _idCliente fecha subtotal descuento iva total serie folio } clientes { id nombre apepat apemat correo rfc activo } datosfacturas { id _idFactura producto cantidad_producto precio_unitario precio_total iva_unitario iva_total descuento } } }`:`query { ${field}(input:{limit:${size},offset:${offset}}) { data { id nombre apepat apemat correo rfc activo descripcion precio tieneVariaciones subtotal descuento iva total serie folio producto cantidad_producto precio_unitario precio_total iva_unitario iva_total upc _idProducto } } }`;response=await fetch(`${baseUrl}/research/graphql`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query})})}text=await response.text();status=response.status;const payload=JSON.parse(text);if(!response.ok||payload.errors?.length)error=payload.errors?.map(e=>e.message).join('; ')||payload.message||`HTTP ${status}`;}catch(e){error=e.message;text='';status=0}return{latencyMs:performance.now()-start,bytes:Buffer.byteLength(text),status,error}}
async function round(protocol) {
  const results = [];
  for (let completed = 0; completed < requestsPerRepetition; completed += workers) {
    const batch = Math.min(workers, requestsPerRepetition - completed);
    results.push(...await Promise.all(Array.from({ length: batch }, () => execute(protocol))));
  }
  return results;
}

function stats(values) {
  if (!values.length) return { medianMs: 0, averageMs: 0, standardDeviationMs: 0, minMs: 0, maxMs: 0, p95Ms: 0, p99Ms: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const median = sorted.length % 2 ? sorted[Math.floor(sorted.length / 2)] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
  return { medianMs: median, averageMs: average, standardDeviationMs: Math.sqrt(variance), minMs: sorted[0], maxMs: sorted[sorted.length - 1], p95Ms: percentile(sorted, .95), p99Ms: percentile(sorted, .99) };
}

async function main() {
  const rows = [];
  const failures = [];
  for (const protocol of ['REST-multi-call','REST-agregado','GraphQL-sin-DataLoader','GraphQL-con-DataLoader','GraphQL-aggregation']) {
    for (let i = 0; i < warmup; i++) await round(protocol);
    for (let repetition = 1; repetition <= repetitions; repetition++) {
      const started = performance.now();
      const results = await round(protocol);
      const failed = results.filter(r => r.error);
      if (failed.length) failures.push({ protocol, repetition, errors: failed.length, firstError: failed[0].error });
      const elapsed = (performance.now() - started) / 1000;
      const lat = results.map(r => r.latencyMs);
      rows.push({ scenario, protocol, stack: 'ray', platform: 'docker-compose', mongo_location: 'remote', repetition, requests_per_repetition: requestsPerRepetition, workers, size, offset, latencyMs: lat.reduce((a, b) => a + b, 0) / lat.length, ...stats(lat), bytes: results.reduce((n, r) => n + r.bytes, 0), requests: results.length, throughput: results.length / elapsed, cpuPercent: null, memoryBytes: null, mongoMs: null, errors: results.filter(r => r.error).length, conditions: { mongoCache: 'warm-required', ingestion: 'stopped-required', indexes: 'required' } });
    }
  }
  if (failures.length) throw new Error(`Ray benchmark failed: ${JSON.stringify(failures.slice(0, 10))}`);
  const dir = path.resolve(__dirname, '..', 'logs', 'ray-docker');
  fs.mkdirSync(dir, { recursive: true });
  const summary = {};
  for (const protocol of ['REST-multi-call','REST-agregado','GraphQL-sin-DataLoader','GraphQL-con-DataLoader','GraphQL-aggregation']) {
    const group = rows.filter(r => r.protocol === protocol);
    summary[protocol] = { repetitions: group.length, requestsPerRepetition, totalRequests: group.length * requestsPerRepetition, ...stats(group.map(r => r.latencyMs)), p99Reliability: group.length >= 100 ? 'p99 descriptivo con suficientes repeticiones' : 'p99 no fiable con pocas repeticiones' };
  }
  fs.writeFileSync(path.join(dir, `${scenario}.json`), JSON.stringify({ run_id: `ray-${Date.now()}`, repetitions: rows, requests_per_repetition: requestsPerRepetition, workers, summary }, null, 2) + '\n');
  console.log(`Ray benchmark saved: ${dir}/${scenario}.json`);
}
main().catch(e => { console.error(e.stack || e); process.exit(1) });
