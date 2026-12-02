// API COMPARISON: REST vs GraphQL para CRUD de datos
// Ambos endpoints se conectan a la misma MongoDB que los seeders

const express = require('express');
const { ApolloServer, gql } = require('apollo-server-express');
const { MongoClient } = require('mongodb');
const client = require('prom-client');
const fs = require('node:fs');
const path = require('node:path');

// CONFIGURACION
const PORT = process.env.PORT || 4000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const DB_NAME = process.env.DB_NAME || 'baseDR';
const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '..', 'data');
const METRICS_LOG_FILE = path.join(DATA_DIR, 'api_comparison_metrics.log');
const METRICS_PROM_FILE = path.join(DATA_DIR, 'api_comparison_metrics.prom');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

async function persistMetrics(text) {
  try {
    const timestamp = new Date().toISOString();
    const entry = `# Metrics snapshot ${timestamp}\n${text}\n`;
    await fs.promises.appendFile(METRICS_LOG_FILE, entry);
    await fs.promises.writeFile(METRICS_PROM_FILE, text);
  } catch (err) {
    console.error('Error escribiendo métricas en disco:', err.message);
  }
}

if (!MONGO_URI || MONGO_URI.trim() === '') {
  console.error('ERROR: MONGO_URI requerido en .env');
  process.exit(1);
}

// METRICAS: Prometheus
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

const restInsertCounter = new client.Counter({
  name: 'api_rest_inserts_total',
  help: 'Total de inserciones vía REST',
  registers: [registry],
});

const graphqlInsertCounter = new client.Counter({
  name: 'api_graphql_inserts_total',
  help: 'Total de inserciones vía GraphQL',
  registers: [registry],
});

const restErrorCounter = new client.Counter({
  name: 'api_rest_errors_total',
  help: 'Errores en REST',
  registers: [registry],
});

const graphqlErrorCounter = new client.Counter({
  name: 'api_graphql_errors_total',
  help: 'Errores en GraphQL',
  registers: [registry],
});

const apiRequestsTotal = new client.Counter({
  name: 'api_requests_total',
  help: 'Total de peticiones recibidas por tipo de API',
  labelNames: ['api_type'],
  registers: [registry],
});

const apiResponsesTotal = new client.Counter({
  name: 'api_responses_total',
  help: 'Total de respuestas por tipo de API y estado HTTP',
  labelNames: ['api_type', 'status_code'],
  registers: [registry],
});

const apiActiveRequests = new client.Gauge({
  name: 'api_active_requests',
  help: 'Peticiones activas por tipo de API',
  labelNames: ['api_type'],
  registers: [registry],
});

const restLatencyHistogram = new client.Histogram({
  name: 'api_rest_http_latency_ms_v2',
  help: 'Latencia HTTP completa REST en ms',
  buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
  registers: [registry],
});

const graphqlLatencyHistogram = new client.Histogram({
  name: 'api_graphql_http_latency_ms_v2',
  help: 'Latencia HTTP completa GraphQL en ms',
  buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
  registers: [registry],
});

// MONGODB
let db;
const mongoClient = new MongoClient(MONGO_URI);

// ESQUEMA GraphQL
const typeDefs = gql`
  type Resultado {
    success: Boolean!
    message: String!
    insertedId: String
  }

  type Query {
    ping: String!
  }

  type Mutation {
    insertCliente(nombre: String!, email: String!, ciudad: String!): Resultado!
    insertProducto(nombre: String!, precio: Float!, stock: Int!): Resultado!
    insertFactura(numero: String!, monto: Float!, estado: String!): Resultado!
  }
`;

// RESOLVERS GraphQL
const resolvers = {
  Query: {
    ping: () => 'pong',
  },
  Mutation: {
    insertCliente: async (_, { nombre, email, ciudad }) => {
      try {
        await validateCollection('clientes');
        const result = await db.collection('clientes').insertOne({
          nombre,
          email,
          ciudad,
          createdAt: new Date(),
        });
        graphqlInsertCounter.inc();
        return {
          success: true,
          message: 'Cliente insertado',
          insertedId: result.insertedId.toString(),
        };
      } catch (err) {
        graphqlErrorCounter.inc();
        return {
          success: false,
          message: err.message,
          insertedId: null,
        };
      }
    },

    insertProducto: async (_, { nombre, precio, stock }) => {
      try {
        await validateCollection('productos');
        const result = await db.collection('productos').insertOne({
          nombre,
          precio,
          stock,
          createdAt: new Date(),
        });
        graphqlInsertCounter.inc();
        return {
          success: true,
          message: 'Producto insertado',
          insertedId: result.insertedId.toString(),
        };
      } catch (err) {
        graphqlErrorCounter.inc();
        return {
          success: false,
          message: err.message,
          insertedId: null,
        };
      }
    },

    insertFactura: async (_, { numero, monto, estado }) => {
      try {
        await validateCollection('facturas');
        const result = await db.collection('facturas').insertOne({
          numero,
          monto,
          estado,
          createdAt: new Date(),
        });
        graphqlInsertCounter.inc();
        return {
          success: true,
          message: 'Factura insertada',
          insertedId: result.insertedId.toString(),
        };
      } catch (err) {
        graphqlErrorCounter.inc();
        return {
          success: false,
          message: err.message,
          insertedId: null,
        };
      }
    },
  },
};

// UTILIDADES: Validar que colección existe
function validateInsertInput(collectionName, values) {
  const isString = (value) => typeof value === 'string';
  const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
  if (collectionName === 'clientes'
    && (!isString(values.nombre) || !isString(values.email) || !isString(values.ciudad))) {
    throw new Error('nombre, email y ciudad deben ser strings');
  }
  if (collectionName === 'productos'
    && (!isString(values.nombre) || !isNumber(values.precio)
      || !Number.isInteger(values.stock) || values.stock < -2147483648 || values.stock > 2147483647)) {
    throw new Error('nombre debe ser string, precio número y stock entero de 32 bits');
  }
  if (collectionName === 'facturas'
    && (!isString(values.numero) || !isNumber(values.monto) || !isString(values.estado))) {
    throw new Error('numero y estado deben ser strings, monto debe ser número');
  }
}

async function validateCollection(collectionName) {
  const collections = await db.listCollections({ name: collectionName }).toArray();
  if (collections.length === 0) {
    throw new Error(`Colección '${collectionName}' no existe en MongoDB`);
  }
}

// SERVIDOR Express
async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Capture before the JSON body parser so REST and GraphQL share the same start boundary.
  app.use((req, res, next) => {
    req.apiComparisonStartedAt = process.hrtime.bigint();
    next();
  });
  app.use(express.json());

  app.use((req, res, next) => {
    let apiType = 'other';
    if (req.path === '/graphql') apiType = 'graphql';
    else if (req.path.startsWith('/rest')) apiType = 'rest';
    const requestStartedAt = req.apiComparisonStartedAt || process.hrtime.bigint();
    const isInsertOperation = apiType === 'rest'
      ? req.path.startsWith('/rest/insert/')
      : apiType === 'graphql' && /\binsert(?:Cliente|Producto|Factura)\b/.test(req.body?.query || '');
    apiRequestsTotal.labels({ api_type: apiType }).inc();
    apiActiveRequests.labels({ api_type: apiType }).inc();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - requestStartedAt) / 1e6;
      if (isInsertOperation && apiType === 'rest') restLatencyHistogram.observe(durationMs);
      if (isInsertOperation && apiType === 'graphql') graphqlLatencyHistogram.observe(durationMs);
      if (apiType === 'graphql' && res.statusCode >= 400) graphqlErrorCounter.inc();
      apiResponsesTotal.labels({ api_type: apiType, status_code: String(res.statusCode) }).inc();
      apiActiveRequests.labels({ api_type: apiType }).dec();
    });
    next();
  });

  // CONEXION MongoDB
  try {
    await mongoClient.connect();
    db = mongoClient.db(DB_NAME);
    console.log('Conectado a MongoDB: host/credentials redacted');
  } catch (err) {
    console.error('Error conectando MongoDB:', err.message);
    process.exit(1);
  }

  // ENDPOINT REST: Insertar Cliente
  app.post('/rest/insert/cliente', async (req, res) => {
    try {
      const { nombre, email, ciudad } = req.body;
      validateInsertInput('clientes', { nombre, email, ciudad });
      await validateCollection('clientes');
      const result = await db.collection('clientes').insertOne({
        nombre,
        email,
        ciudad,
        createdAt: new Date(),
      });
      restInsertCounter.inc();
      res.json({
        success: true,
        message: 'Cliente insertado',
        insertedId: result.insertedId.toString(),
      });
    } catch (err) {
      restErrorCounter.inc();
      res.status(400).json({
        success: false,
        message: err.message,
      });
    }
  });

  // ENDPOINT REST: Insertar Producto
  app.post('/rest/insert/producto', async (req, res) => {
    try {
      const { nombre, precio, stock } = req.body;
      validateInsertInput('productos', { nombre, precio, stock });
      await validateCollection('productos');
      const result = await db.collection('productos').insertOne({
        nombre,
        precio,
        stock,
        createdAt: new Date(),
      });
      restInsertCounter.inc();
      res.json({
        success: true,
        message: 'Producto insertado',
        insertedId: result.insertedId.toString(),
      });
    } catch (err) {
      restErrorCounter.inc();
      res.status(400).json({
        success: false,
        message: err.message,
      });
    }
  });

  // ENDPOINT REST: Insertar Factura
  app.post('/rest/insert/factura', async (req, res) => {
    try {
      const { numero, monto, estado } = req.body;
      validateInsertInput('facturas', { numero, monto, estado });
      await validateCollection('facturas');
      const result = await db.collection('facturas').insertOne({
        numero,
        monto,
        estado,
        createdAt: new Date(),
      });
      restInsertCounter.inc();
      res.json({
        success: true,
        message: 'Factura insertada',
        insertedId: result.insertedId.toString(),
      });
    } catch (err) {
      restErrorCounter.inc();
      res.status(400).json({
        success: false,
        message: err.message,
      });
    }
  });

  // METRICAS
  app.get('/metrics', async (req, res) => {
    const metrics = await registry.metrics();
    await persistMetrics(metrics);
    res.set('Content-Type', registry.contentType);
    res.end(metrics);
  });

  // HEALTH CHECK
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', db: 'connected' });
  });

  // APOLLO GraphQL
  const server = new ApolloServer({
    typeDefs,
    resolvers,
  });

  await server.start();
  server.applyMiddleware({ app });

  app.listen(PORT, () => {
    console.log(`API Comparison escuchando en puerto ${PORT}`);
    console.log(`REST endpoints: /rest/insert/{cliente|producto|factura}`);
    console.log(`GraphQL: /graphql`);
    console.log(`Métricas: /metrics`);
  });
}

startServer().catch(err => {
  console.error('Error iniciando servidor:', err);
  process.exit(1);
});
