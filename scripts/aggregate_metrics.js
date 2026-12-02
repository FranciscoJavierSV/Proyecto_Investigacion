#!/usr/bin/env node
const fs = require('fs');
const readline = require('readline');
const path = require('path');

const METRICS_FILE = path.resolve(__dirname, '..', 'logs', 'metrics.jsonl');
const OUT_FILE = path.resolve(__dirname, '..', 'logs', 'metrics_summary.json');

function percentile(arr, p) {
  if (!arr.length) return null;
  const sorted = arr.slice().sort((a,b)=>a-b);
  const idx = (p/100) * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

async function main(){
  if (!fs.existsSync(METRICS_FILE)) {
    console.error('No metrics file:', METRICS_FILE);
    process.exit(1);
  }

  // Only aggregate the shared HTTP middleware record. Older GraphQL resolver-only
  // rows used a different timing boundary and are intentionally excluded.
  const groups = {}; // key -> { response_time_ms: [], payload_bytes: [], ttfb_ms: [] }

  const rl = readline.createInterface({ input: fs.createReadStream(METRICS_FILE), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch(e){ continue; }
    if (obj.source !== 'http' || !['rest', 'graphql'].includes(obj.api_type)) continue;
    const endpoint = obj.endpoint || 'unknown';
    const key = `${obj.api_type}::${endpoint}`;
    if (!groups[key]) groups[key] = { response_time_ms: [], payload_bytes: [], ttfb_ms: [], count: 0 };
    const g = groups[key];
    if (obj.response_time_ms != null) g.response_time_ms.push(Number(obj.response_time_ms));
    if (obj.payload_bytes != null) g.payload_bytes.push(Number(obj.payload_bytes));
    if (obj.ttfb_ms != null) g.ttfb_ms.push(Number(obj.ttfb_ms));
    g.count += 1;
  }

  const out = {};
  for (const k of Object.keys(groups)){
    const g = groups[k];
    out[k] = {
      count: g.count,
      response_time_ms: { p50: percentile(g.response_time_ms,50), p95: percentile(g.response_time_ms,95), p99: percentile(g.response_time_ms,99) },
      payload_bytes_avg: g.payload_bytes.length ? g.payload_bytes.reduce((sum, value) => sum + value, 0) / g.payload_bytes.length : null,
      ttfb_body_ms: { p50: percentile(g.ttfb_ms,50), p95: percentile(g.ttfb_ms,95), p99: percentile(g.ttfb_ms,99) }
    };
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
  console.log('Summary written to', OUT_FILE);
}

main().catch(err=>{ console.error(err); process.exit(1); });
