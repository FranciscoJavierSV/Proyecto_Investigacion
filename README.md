# BaseDR Docker integrado

Resumen rápido:

- Qué es: proyecto Docker que integra la ingesta (Kafka + consumer), las APIs (REST y GraphQL) y la pila de monitoreo (Prometheus + Grafana) para facilitar pruebas y demostraciones.
- Objetivo: levantar localmente todo el conjunto de servicios con un único comando para probar comparativas y métricas.
- Inicio rápido (desde la raíz del proyecto):

  ```bash
  cd <ruta_del_proyecto>
  docker compose --profile core --profile comparison --profile research --profile monitoring up --build -d
  ```

- Dashboards: 5 dashboards originales y 2 dashboards curados adicionales disponibles en Grafana.

  Grafana provisiona los cinco dashboards originales desde `monitoring/dashboards/`. Las vistas adicionales de `monitoring/dashboards-curated/` están disponibles para comparaciones más claras y no reemplazan ninguna comprobación existente.

  - **REST vs GraphQL — Comparación justa:** latencia HTTP completa, p95/p99, payload, throughput, errores y tiempo de MongoDB.
  - **Ingesta — Kafka → Consumer → MongoDB:** mensajes, documentos insertados, errores y latencia por lote.

- Manual detallado: seguir MANUAL_USUARIO.md y MANUAL_COMANDOS.md para procedimientos paso a paso, comandos y verificación de métricas.

## Dependencia externa

MongoDB es una dependencia configurable. Puede ser local o estar en otro servidor; cada servicio usa la URI definida en `.env`.

## Preparacion

```bash
cd <ruta_del_proyecto>
cp .env.example .env
# Editar solamente .env con los valores reales del túnel o credenciales locales (NO subir .env)
```

La URI debe ser alcanzable desde los contenedores. Para una Mongo instalada en el mismo equipo puede usarse `host.docker.internal` en lugar de `localhost`.

## Arranque completo

```bash
docker compose --profile core --profile comparison --profile research --profile monitoring up --build -d
```

Servicios publicados:

- API comparison: http://localhost:4000
- Research API GraphQL: http://localhost:4001/graphql
- Research API REST: http://localhost:4001/rest
- Consumer metrics: http://localhost:9464/metrics
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3000 (admin/admin)

Grafana carga automáticamente los dashboards curados desde `monitoring/dashboards-curated/`:

- **REST vs GraphQL — Comparación justa:** latencia HTTP completa, p95/p99, payload, throughput, errores y tiempo de MongoDB.
- **Ingesta — Kafka → Consumer → MongoDB:** mensajes, documentos insertados, errores y latencia por lote.

Ajusta los slugs/UID si tu instancia de Grafana generó identificadores distintos.

## Generar datos

Con Kafka y consumer activos, ejecutar el seeder una sola vez cuando se necesite:

```bash
docker compose --profile seed run --rm seed
```

## Operacion

```bash
docker compose ps
docker compose logs -f consumer
docker compose logs -f research-api
docker compose down
```

No se crea MongoDB local ni se requiere una red Docker externa manual. Compose crea su red privada automáticamente.

## Prototipo experimental con Ray

La rama `ray` contiene versiones Ray Serve de las APIs Research y Comparison, con rutas REST/GraphQL y métricas bajo `/research` y `/comparison`. Kafka, consumer y seeders siguen en el despliegue actual. Consulta [services/ray/README.md](services/ray/README.md) para el mapa, los pasos de ejecución y las limitaciones.

## Comparación empresarial recomendada

La comparación principal usa pantallas realistas, no consultas generales a todas las colecciones:

```bash
./run.sh setup
./run.sh all
./run.sh seed
./run.sh validate-enterprise
```

Para ejecutarlas por separado:

```bash
./run.sh enterprise -e clientes-catalogo -n 30 -s 50
./run.sh enterprise -e productos-catalogo -n 30 -s 50
./run.sh enterprise -e facturas-resumen -n 30 -s 50
./run.sh enterprise -e datos-factura-resumen -n 30 -s 50
./run.sh enterprise -e variaciones-catalogo -n 30 -s 50
```

Antes de publicar una conclusión, confirma que los cinco escenarios tienen cero errores y cero diferencias de conteo. El validador rechaza la ejecución si alguno falla.
