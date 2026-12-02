#!/usr/bin/env node

// End-to-end paired benchmark for equivalent REST and GraphQL inserts.
const { performance } = require('node:perf_hooks');

const baseUrl = (process.env.COMPARISON_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const requests = Math.max(1, Number.parseInt(process.argv[2] || '20', 10));
const restPath = '/rest/insert/cliente';
const graphqlPath = '/graphql';

async function sendRest(input) {
  const started = performance.now();
  try {
    const response = await fetch(`${baseUrl}${restPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    const text = await response.text();
    const latencyMs = performance.now() - started;
    const payload = JSON.parse(text);
    const success = response.ok && payload.success === true && Boolean(payload.insertedId);
    return { success, latencyMs, bytes: Buffer.byteLength(text), status: response.status, error: success ? null : payload.message };
  } catch (error) {
    return { success: false, latencyMs: performance.now() - started, bytes: 0, error: error.message };
  }
}

async function sendGraphQL(input) {
  const query = `mutation InsertCliente($nombre: String!, $email: String!, $ciudad: String!) {
    insertCliente(nombre: $nombre, email: $email, ciudad: $ciudad) {
      success message insertedId
    }
  }`;
  const started = performance.now();
  try {
    const response = await fetch(`${baseUrl}${graphqlPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: input }),
    });
    const text = await response.text();
    const latencyMs = performance.now() - started;
    const payload = JSON.parse(text);
    const result = payload.data?.insertCliente;
    const success = response.ok && !payload.errors?.length && result?.success === true && Boolean(result.insertedId);
    return { success, latencyMs, bytes: Buffer.byteLength(text), status: response.status, error: payload.errors?.map((e) => e.message).join('; ') || result?.message };
  } catch (error) {
    return { success: false, latencyMs: performance.now() - started, bytes: 0, error: error.message };
  }
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1] ?? sorted.at(-1);
}

function summary(results) {
  const successes = results.filter((result) => result.success);
  const latencies = successes.map((result) => result.latencyMs);
  const payloads = successes.map((result) => result.bytes);
  return {
    total: results.length,
    success: successes.length,
    errors: results.length - successes.length,
    avgMs: latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : 0,
    p50Ms: percentile(latencies, 0.50),
    p95Ms: percentile(latencies, 0.95),
    avgPayloadBytes: payloads.length ? payloads.reduce((sum, value) => sum + value, 0) / payloads.length : 0,
  };
}

async function main() {
  const restResults = [];
  const graphqlResults = [];
  const warmupCount = Math.min(3, requests);

  console.log(`REST vs GraphQL insert paired benchmark: ${requests} samples each`);
  console.log(`Target: ${baseUrl}`);
  console.log('Both sides insert one cliente with the same fields; paired requests run sequentially in randomized order.');

  let pairSequence = Promise.resolve();
  for (let index = 0; index < requests + warmupCount; index++) {
    const pairIndex = index;
    pairSequence = pairSequence.then(async () => {
      const input = {
        nombre: `Benchmark pair ${pairIndex}`,
        email: `benchmark-${Date.now()}-${pairIndex}@example.test`,
        ciudad: 'Benchmark City',
      };
      const order = Math.random() < 0.5 ? ['rest', 'graphql'] : ['graphql', 'rest'];
      const pair = {};
      await order.reduce((sequence, protocol) => sequence.then(async () => {
        pair[protocol] = protocol === 'rest'
          ? await sendRest(input)
          : await sendGraphQL(input);
      }), Promise.resolve());
      if (pairIndex >= warmupCount) {
        restResults.push(pair.rest);
        graphqlResults.push(pair.graphql);
      }
    });
  }
  await pairSequence;

  const rest = summary(restResults);
  const graphql = summary(graphqlResults);
  console.log('\nSuccessful samples only for latency/payload:');
  console.table([
    { protocol: 'REST', ...rest },
    { protocol: 'GraphQL', ...graphql },
  ]);
  console.log(`Warm-up pairs excluded: ${warmupCount}`);

  const report = {
    scenario: 'insert_cliente',
    target: baseUrl,
    requestsPerProtocol: requests,
    warmupPairsExcluded: warmupCount,
    ordering: 'randomized paired; sequential requests; concurrency=1',
    equivalence: 'same Mongo collection, fields, values per pair, one insert per request',
    rest,
    graphql,
    failures: {
      rest: restResults.filter((result) => !result.success),
      graphql: graphqlResults.filter((result) => !result.success),
    },
  };
  console.log('\nJSON report:');
  console.log(JSON.stringify(report, null, 2));
  if (rest.errors || graphql.errors) process.exitCode = 1;
}

void main().catch((error) => {
  console.error('Benchmark failed:', error);
  process.exitCode = 1;
});
