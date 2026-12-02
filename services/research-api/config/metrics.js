const client = require('prom-client');
const { performance } = require("node:perf_hooks");
const { writeMetricsLog } = require('../logs/logger');

const register = new client.Registry();

client.collectDefaultMetrics({ register });

// =========================
// METRICS
// =========================

// Response time
const httpRequestDuration = new client.Histogram({
	name: 'http_request_duration_ms_v2',
	help: 'Duración de requests en ms',
	labelNames: ['api_type'],
	buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000]
});

// Throughput
const httpRequestsTotal = new client.Counter({
	name: 'http_requests_total',
	help: 'Total de requests',
	labelNames: ['api_type']
});

// Payload size
const payloadSize = new client.Histogram({
	name: 'response_size_bytes_v2',
	help: 'Tamaño del payload en bytes',
	labelNames: ['api_type'],
	buckets: [500, 1000, 5000, 10000, 50000, 100000, 500000, 1000000, 5000000, 10000000]
});

// TTFB
const ttfbMetric = new client.Histogram({
	name: 'ttfb_ms_v2',
	help: 'Tiempo hasta el primer byte del cuerpo de respuesta HTTP en ms',
	labelNames: ['api_type'],
	buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000]
});

// Error rate
const errorsTotal = new client.Counter({
	name: 'errors_total_v2',
	help: 'Errores totales',
	labelNames: ['api_type']
});

errorsTotal.labels({ api_type: 'rest' }).inc(0);
errorsTotal.labels({ api_type: 'graphql' }).inc(0);

// CPU usage
const cpuUsage = new client.Gauge({
	name: 'request_cpu_time_ms_v2',
	help: 'Tiempo de CPU acumulado durante una solicitud HTTP, en ms; no es porcentaje',
	labelNames: ['api_type']
});

// Memory usage
const memoryUsage = new client.Gauge({
	name: 'request_heap_bytes_v2',
	help: 'Memoria heap del proceso observada al terminar una solicitud; no es consumo atribuible a ella',
	labelNames: ['api_type']
});

// DB fetch duration (total DB fetch per request)
const dbFetchDuration = new client.Histogram({
	name: 'db_fetch_duration_ms',
	help: 'Duración total de fetch a la BD en ms',
	labelNames: ['api_type','operation'],
	buckets: [1,5,10,25,50,100,250,500,1000,2500,5000,10000,30000]
});

const httpResponsesTotal = new client.Counter({
	name: 'http_responses_total',
	help: 'Respuestas HTTP por codigo de estado',
	labelNames: ['api_type', 'status_code']
});

const httpActiveRequests = new client.Gauge({
	name: 'http_active_requests',
	help: 'Requests HTTP actualmente en proceso',
	labelNames: ['api_type']
});

// Middleware común para medir REST y GraphQL desde la entrada hasta finalizar HTTP.
const metricsMiddleware = (req, res, next) => {
	const requestPath = req.originalUrl.split('?')[0];
	if (!requestPath.startsWith('/rest') && !requestPath.startsWith('/graphql')) {
		return next();
	}
	const startedAt = performance.now();
	const startCpu = process.cpuUsage();
	let responseSize = 0;
	let firstBodyByteAt = null;
	const responsePrefix = [];
	let responsePrefixBytes = 0;
	const apiType = requestPath.startsWith('/graphql') ? 'graphql' : 'rest';
	const MAX_GRAPHQL_ERROR_PREFIX_BYTES = 64 * 1024;

	const originalWrite = res.write;
	const originalEnd = res.end;
	const recordChunk = (chunk, encoding) => {
		if (chunk === undefined || chunk === null || typeof chunk === 'function') return;
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding || 'utf8');
		if (buffer.length === 0) return;
		if (firstBodyByteAt === null) firstBodyByteAt = performance.now();
		responseSize += buffer.length;
		if (responsePrefixBytes < MAX_GRAPHQL_ERROR_PREFIX_BYTES) {
			const remaining = MAX_GRAPHQL_ERROR_PREFIX_BYTES - responsePrefixBytes;
			const slice = buffer.length > remaining ? buffer.subarray(0, remaining) : buffer;
			responsePrefix.push(slice);
			responsePrefixBytes += slice.length;
		}
	};

	res.write = function (chunk, encoding, callback) {
		recordChunk(chunk, encoding);
		return originalWrite.call(this, chunk, encoding, callback);
	};

	res.end = function (chunk, encoding, callback) {
		recordChunk(chunk, encoding);
		return originalEnd.call(this, chunk, encoding, callback);
	};

	httpActiveRequests.labels({ api_type: apiType }).inc();

	res.on('finish', () => {
		const labels = { api_type: apiType };
		const durationMs = performance.now() - startedAt;
		const ttfbMs = firstBodyByteAt === null ? durationMs : firstBodyByteAt - startedAt;
		let logicalGraphQLErrors = 0;
		if (apiType === 'graphql' && responsePrefix.length > 0) {
			try {
				const body = JSON.parse(Buffer.concat(responsePrefix).toString('utf8'));
				logicalGraphQLErrors = Array.isArray(body.errors) ? body.errors.length : 0;
			} catch {
				// Non-JSON or truncated payload: HTTP status still determines transport errors.
			}
		}
		httpRequestsTotal.labels(labels).inc();
		httpRequestDuration.labels(labels).observe(durationMs);
		payloadSize.labels(labels).observe(responseSize);
		ttfbMetric.labels(labels).observe(ttfbMs);
		httpResponsesTotal.labels({ ...labels, status_code: String(res.statusCode) }).inc();
		if (res.statusCode >= 400 || logicalGraphQLErrors > 0) {
			errorsTotal.labels(labels).inc(Math.max(1, logicalGraphQLErrors));
		}
		const endCpu = process.cpuUsage(startCpu);
		const cpuMs = (endCpu.user + endCpu.system) / 1000;
		const mem = process.memoryUsage().heapUsed;

		cpuUsage.labels(labels).set(cpuMs);
		memoryUsage.labels(labels).set(mem);
		httpActiveRequests.labels(labels).dec();

		writeMetricsLog({
			source: 'http',
			endpoint: requestPath,
			api_type: apiType,
			method: req.method,
			status_code: res.statusCode,
			queryName: `${apiType.toUpperCase()} - ${req.method} ${req.originalUrl}`,
			responseTime: durationMs.toFixed(2),
			response_time_ms: Number(durationMs.toFixed(2)),
			ttfb: ttfbMs.toFixed(2),
			ttfb_ms: Number(ttfbMs.toFixed(2)),
			payloadSize: responseSize,
			payload_bytes: responseSize,
			cpuUsage: cpuMs.toFixed(2),
			cpu_ms: Number(cpuMs.toFixed(2)),
			memoryUsage: mem,
			errors: res.statusCode >= 400 ? 1 : logicalGraphQLErrors
		});
	});
	next();
}

register.registerMetric(httpRequestDuration);
register.registerMetric(httpRequestsTotal);
register.registerMetric(payloadSize);
register.registerMetric(ttfbMetric);
register.registerMetric(errorsTotal);
register.registerMetric(cpuUsage);
register.registerMetric(memoryUsage);
register.registerMetric(dbFetchDuration);
register.registerMetric(httpResponsesTotal);
register.registerMetric(httpActiveRequests);

module.exports = {
	register,
	httpRequestDuration,
	httpRequestsTotal,
	payloadSize,
	ttfbMetric,
	dbFetchDuration,
	errorsTotal,
	cpuUsage,
	memoryUsage,
	httpResponsesTotal,
	httpActiveRequests,
	metricsMiddleware
};