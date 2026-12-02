#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const net = require('node:net');
const { performance } = require('node:perf_hooks');

const uri = process.env.MONGO_URI;
if (!uri) throw new Error('MONGO_URI is required');

function redactAndParseMongoUri(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    throw new Error('MONGO_URI has an invalid MongoDB URI format');
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) throw new Error('MONGO_URI must use mongodb or mongodb+srv');
  const dbName = parsed.pathname && parsed.pathname !== '/' ? decodeURIComponent(parsed.pathname.slice(1).split('/')[0]) : 'admin';
  const host = parsed.hostname;
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : (parsed.protocol === 'mongodb+srv:' ? 27017 : 27017);
  if (!host) throw new Error('MONGO_URI has no host');
  return { host, port, dbName };
}

function tcpPing(host, port) {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = net.createConnection({ host, port, timeout: 5000 });
    socket.once('connect', () => { const ms = performance.now() - started; socket.destroy(); resolve(ms); });
    socket.once('timeout', () => { socket.destroy(); resolve(null); });
    socket.once('error', () => { socket.destroy(); resolve(null); });
  });
}

async function main() {
  const { host, port, dbName } = redactAndParseMongoUri(uri);
  let dnsMs = null;
  let dnsHost = host;
  const dnsStarted = performance.now();
  try {
    const resolved = await dns.lookup(host, { all: true });
    dnsMs = performance.now() - dnsStarted;
    dnsHost = resolved[0]?.address || host;
  } catch (_) {}
  const tcpMs = await tcpPing(dnsHost, port);

  const report = {
    timestamp: new Date().toISOString(),
    host,
    port,
    dbName,
    mongoLocation: 'remote',
    apiLocation: process.env.API_LOCATION || 'local',
    mongoVersion: process.env.MONGO_VERSION || null,
    serverDescription: process.env.MONGO_SERVER_DESCRIPTION || null,
    dnsRTTms: dnsMs === null ? null : Number(dnsMs.toFixed(3)),
    networkRTTms: tcpMs === null ? null : Number(tcpMs.toFixed(3)),
  };
  const outDir = path.resolve(__dirname, '..', 'logs');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'mongo_metadata.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
main().catch((error) => { console.error(error.message); process.exit(1); });
