require('dotenv').config();

const express = require('express');
const { createYoga } = require('graphql-yoga');

const { connectDB, getDB } = require('./config/db');
const { schema } = require('./graphql/schema');
const { register, metricsMiddleware } = require('./config/metrics');

const allRoutes = require('./restapi/routes/all.routes');
const clienteRoutes = require('./restapi/routes/cliente.routes');
const productoRoutes = require('./restapi/routes/producto.routes');
const variacionRoutes = require('./restapi/routes/variacion.routes');
const facturaRoutes = require('./restapi/routes/factura.routes');
const datosFacturaRoutes = require('./restapi/routes/datosFactura.routes');
const { router: scenarioRoutes } = require('./restapi/routes/scenario.routes');

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT || 4000;

// Misma medición HTTP de inicio a fin para REST y GraphQL.
app.use(metricsMiddleware);
app.use(express.json());

async function startServer() {
	await connectDB();
	const db = getDB();
	const yoga = createYoga({
		schema,
		context: ({ request }) => ({ db, request })
	});

	app.use('/graphql', yoga);
	app.use('/rest/', allRoutes);
	app.use('/rest/clientes', clienteRoutes);
	app.use('/rest/datosfacturas', datosFacturaRoutes);
	app.use('/rest/facturas', facturaRoutes);
	app.use('/rest/productos', productoRoutes);
	app.use('/rest/variaciones', variacionRoutes);
	app.use('/rest/scenarios', scenarioRoutes);

	app.get('/metrics', async (req, res) => {
		res.set('Content-Type', register.contentType);
		res.end(await register.metrics());
	});

	app.listen(PORT, () => {
		console.log(`Servidor corriendo en puerto ${PORT}`);
		console.log(`GraphQL: http://localhost:${PORT}/graphql`);
		console.log(`REST: http://localhost:${PORT}/rest`);
		console.log('Prometheus: http://localhost:9090');
		console.log('Grafana: http://localhost:3000');
	});
}

startServer().catch((error) => {
	console.error('Error iniciando Research API:', error);
	process.exit(1);
});