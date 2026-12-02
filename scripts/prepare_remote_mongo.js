#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(root, 'logs', 'mongo-campaign');
fs.mkdirSync(outputDir, { recursive: true });

function run(file, args = []) {
  const result = spawnSync(process.execPath, [path.join(root, file), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status === 0;
}

if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is required');
  process.exit(1);
}

const metadataOk = run('scripts/mongo_benchmark_metadata.js');
const indexOk = run('scripts/validate_mongo_indexes.js');

const collections = ['clientes', 'productos', 'facturas', 'datosfacturas', 'variaciones'];
const explainResults = [];
for (const collection of collections) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/mongo_explain.js'), collection], {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.status !== 0) {
    console.error(`Explain failed for ${collection}: ${result.stderr || 'unknown error'}`);
    continue;
  }
  try {
    explainResults.push(JSON.parse(result.stdout));
  } catch {
    console.error(`Explain returned invalid JSON for ${collection}`);
  }
}

fs.writeFileSync(path.join(outputDir, 'explain-results.json'), JSON.stringify(explainResults, null, 2) + '\n');

const metadataSource = path.join(root, 'logs', 'mongo_metadata.json');
if (fs.existsSync(metadataSource)) {
  fs.copyFileSync(metadataSource, path.join(outputDir, 'mongo_metadata.json'));
}

console.log(JSON.stringify({ metadataOk, indexOk, explainCollections: explainResults.length, outputDir }, null, 2));
if (!metadataOk || !indexOk || explainResults.length !== collections.length) process.exitCode = 1;
