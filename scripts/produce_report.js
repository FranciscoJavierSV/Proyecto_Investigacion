#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const logsDir = path.join(root, 'logs');
const inputArg = process.argv[2] ? path.resolve(process.argv[2]) : path.join(logsDir, 'enterprise_results.json');
const outCsv = path.join(logsDir, 'benchmark_comparison.csv');
const outReport = path.join(logsDir, 'benchmark_report.md');

fs.mkdirSync(logsDir, { recursive: true });

function csvValue(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function safeReadJson(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function findRows(input) {
  if (Array.isArray(input?.rows)) return input.rows;
  if (Array.isArray(input?.reports)) {
    return input.reports.flatMap((report) => {
      const base = { scenario: report.name || report.scenario, title: report.title || report.name || report.scenario };
      return ['rest', 'graphql'].map((protocol) => ({
        ...base,
        protocol,
        ...(report[protocol] || {}),
      }));
    });
  }
  if (input?.rest || input?.graphql) {
    return ['rest', 'graphql'].map((protocol) => ({
      scenario: input.scenario,
      title: input.scenario,
      protocol,
      ...(input[protocol] || {}),
    }));
  }
  return [];
}

function percentDifference(value, baseline) {
  if (!Number.isFinite(value) || !Number.isFinite(baseline) || baseline === 0) return null;
  return ((value - baseline) / baseline) * 100;
}

function formatMetric(value, unit) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'N/A';
  return `${Number(value).toFixed(2)}${unit}`;
}

function pairRows(rows) {
  const pairs = new Map();
  for (const row of rows) {
    const key = `${row.scenario || row.title || 'unknown'}::${row.stack || 'node'}::${row.platform || 'docker-compose'}`;
    if (!pairs.has(key)) pairs.set(key, { scenario: row.scenario, title: row.title, stack: row.stack || 'node', platform: row.platform || 'docker-compose', rest: null, graphql: null });
    pairs.get(key)[row.protocol] = row;
  }
  return [...pairs.values()].filter((pair) => pair.rest && pair.graphql);
}

const input = safeReadJson(inputArg);
if (!input) {
  console.error(`No se pudo leer el archivo de resultados: ${inputArg}`);
  process.exit(1);
}

const rows = findRows(input);
if (!rows.length) {
  console.error('No se encontraron filas REST/GraphQL compatibles en el JSON de entrada');
  process.exit(1);
}

const csvHeaders = [
  'scenario','title','stack','platform','protocol','requests','successful','errors','success_rate_pct',
  'avg_ms','p50_ms','p95_ms','p99_ms','avg_payload_bytes','throughput_rps','db_fetch_ms','cpu_ms','memory_bytes','error_rate_pct'
];

const csvRows = [csvHeaders.join(',')];
for (const row of rows) {
  const requests = Number(row.requests ?? row.total ?? 0);
  const successful = Number(row.successful ?? row.success ?? requests);
  const errors = Number(row.errors ?? Math.max(0, requests - successful));
  const successRate = requests ? (successful / requests) * 100 : 0;
  csvRows.push(csvHeaders.map((header) => {
    const values = {
      scenario: row.scenario || '', title: row.title || '', stack: row.stack || 'node', platform: row.platform || 'docker-compose', protocol: row.protocol,
      requests, successful, errors, success_rate_pct: successRate.toFixed(2), avg_ms: row.avgMs ?? row.avgLatencyMs ?? '',
      p50_ms: row.p50Ms ?? row.p50 ?? '', p95_ms: row.p95Ms ?? row.p95LatencyMs ?? '', p99_ms: row.p99Ms ?? '',
      avg_payload_bytes: row.avgPayloadBytes ?? '', throughput_rps: row.throughput ?? '', db_fetch_ms: row.dbFetchMs ?? '',
      cpu_ms: row.cpuMs ?? '', memory_bytes: row.memoryBytes ?? '', error_rate_pct: requests ? (errors / requests * 100).toFixed(2) : '0.00'
    };
    return csvValue(values[header]);
  }).join(','));
}
fs.writeFileSync(outCsv, csvRows.join('\n') + '\n');

let md = `# Informe REST vs GraphQL\n\n`;
md += `Fecha de generación: ${new Date().toISOString()}\n\n`;
md += `Archivo de entrada: ${path.relative(root, inputArg)}\n\n`;
md += `CSV generado: ${path.relative(root, outCsv)}\n\n`;
md += `## Resultados por escenario\n\n`;
md += `|Escenario|Stack|REST promedio ms|GraphQL promedio ms|Diferencia GraphQL vs REST|REST p95 ms|GraphQL p95 ms|REST bytes|GraphQL bytes|Ganador latencia|Ganador tamaño|\n`;
md += `|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|\n`;

const restWins = [];
for (const pair of pairRows(rows)) {
  const restAvg = Number(pair.rest.avgMs ?? pair.rest.avgLatencyMs ?? NaN);
  const graphAvg = Number(pair.graphql.avgMs ?? pair.graphql.avgLatencyMs ?? NaN);
  const restP95 = Number(pair.rest.p95Ms ?? pair.rest.p95LatencyMs ?? NaN);
  const graphP95 = Number(pair.graphql.p95Ms ?? pair.graphql.p95LatencyMs ?? NaN);
  const restBytes = Number(pair.rest.avgPayloadBytes ?? NaN);
  const graphBytes = Number(pair.graphql.avgPayloadBytes ?? NaN);
  const diff = percentDifference(graphAvg, restAvg);
  const latencyWinner = Number.isFinite(restAvg) && Number.isFinite(graphAvg) ? (graphAvg < restAvg ? 'GraphQL' : restAvg < graphAvg ? 'REST' : 'Empate') : 'N/A';
  const sizeWinner = Number.isFinite(restBytes) && Number.isFinite(graphBytes) ? (graphBytes < restBytes ? 'GraphQL' : restBytes < graphBytes ? 'REST' : 'Empate') : 'N/A';
  md += `|${pair.title || pair.scenario}|${pair.stack}|${formatMetric(restAvg, '')}|${formatMetric(graphAvg, '')}|${diff === null ? 'N/A' : `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}%`}|${formatMetric(restP95, '')}|${formatMetric(graphP95, '')}|${formatMetric(restBytes, '')}|${formatMetric(graphBytes, '')}|${latencyWinner}|${sizeWinner}|\n`;
  if (latencyWinner === 'REST') restWins.push(`${pair.title || pair.scenario} (${pair.stack})`);
}

md += `\n## Casos donde REST gana\n\n`;
if (restWins.length) {
  for (const item of restWins) md += `- ${item}\n`;
} else {
  md += '- No hubo casos de latencia donde REST superara claramente a GraphQL en los datos disponibles.\n';
}

md += `\n## Condiciones necesarias para interpretar el resultado\n\n`;
md += '- El mismo hardware, límites Docker, número de registros, caché, índices, filtros y paginación deben aplicarse a ambos protocolos.\n';
md += '- Las pruebas REST/GraphQL deben separarse por stack (Node, Python o Ray).\n';
md += '- Se debe documentar hardware, versiones, registros totales y número de repeticiones.\n';
md += '- Los resultados de latencia no deben mezclarse con pruebas de carga o inserciones.\n';
md += '- La ingesta debe estar detenida durante las mediciones de consulta.\n';

md += `\n## Origen de métricas\n\n`;
md += 'La fuente principal debe ser Prometheus o el archivo unificado `logs/metrics.jsonl`. El JSON generado por el benchmark puede usarse como resumen reproducible, no como cálculo independiente duplicado.\n';

fs.writeFileSync(outReport, md);
console.log(`CSV written to ${outCsv}`);
console.log(`Markdown report written to ${outReport}`);
