# Manual de ejecucion

## Arquitectura Docker

- `data-ingestion`: Kafka, consumer y seeders.
- `api-comparison`: inserciones REST y GraphQL para comparar rendimiento.
- `research-api`: consultas REST/GraphQL y métricas detalladas.
- `monitoring`: Prometheus, Grafana y los dashboards provisionados.

Todos los servicios Docker compartan la red privada creada automáticamente por Docker Compose. MongoDB es externo: no se crea como contenedor dentro de este proyecto.

## Validar antes de usar MongoDB

```bash
cd <ruta_del_proyecto>
docker compose config --quiet
docker compose build
```

Estas órdenes validan Compose y construyen las imágenes sin iniciar servicios ni ejecutar consultas a MongoDB.

## Iniciar Docker por partes

```bash
# Kafka y consumer
./run.sh core

# APIs
./run.sh apis

# Prometheus y Grafana
./run.sh monitoring

# Seeder manual
./run.sh seed
```

También se puede usar Docker Compose directamente:

```bash
docker compose --profile core up --build -d
docker compose --profile comparison --profile research up --build -d
docker compose --profile monitoring up -d
docker compose --profile seed run --rm seed
```

Para iniciar la pila Docker completa sin generar datos:

```bash
./run.sh all
```

O directamente:

```bash
docker compose --profile core --profile comparison --profile research --profile monitoring up --build -d
```

## Dashboards

Grafana conserva los cinco dashboards originales de `monitoring/dashboards/`:

- Insertion - REST.
- Insertion Comparison - REST vs GraphQL.
- Queries - GraphQL.
- Queries - REST.
- Consumer.

Además, `monitoring/dashboards-curated/` contiene dos vistas adicionales:

- `REST vs GraphQL — Comparación justa`: latencia HTTP completa, p95/p99, payload, throughput, errores y tiempo de MongoDB.
- `Ingesta — Kafka → Consumer → MongoDB`: mensajes, documentos, errores y latencia por lote.

Los originales no se eliminan: siguen mostrando todas las métricas recopiladas. Las vistas adicionales ayudan a separar y validar la comparación sin sustituir las comprobaciones existentes.

El datasource se define en `monitoring/provisioning/datasources/prometheus.yml` y apunta a `http://prometheus:9090`.

## Despliegue experimental Ray

La rama `ray` añade una variante Python con Ray Serve para las APIs Research y Comparison y un seeder distribuido para las cinco colecciones. El diseño completo, las rutas y los comandos están en [services/ray/README.md](services/ray/README.md).

En Ray se conserva:

- MongoDB como base compartida externa.
- Kafka y el consumer Docker existentes para la ingesta distribuida.
- Prometheus y Grafana fuera del clúster Ray.

Ray no reemplaza automáticamente Docker ni crea una configuración de alta disponibilidad. Las Macs deben estar en una red privada y compartir MongoDB y Kafka.

## Pruebas y evidencia

```bash
./run.sh test
./run.sh query rest -s 50
./run.sh query graphql -s 50
./run.sh benchmark-queries -n 50 -s 100 -e clientes -f full -m paired
./run.sh scalability
./run.sh overfetching
./run.sh aggregate
```

El resumen agregado se guarda en `services/research-api/logs/metrics_summary.json`.

Para sostener una conclusión REST vs GraphQL, usa `paired`, el mismo endpoint, límites y campos equivalentes. Las métricas HTTP nuevas usan sufijo `_v2`; los datos históricos de las métricas anteriores no se deben mezclar con las nuevas porque las unidades y el límite de tiempo no eran iguales.

## Prueba empresarial recomendada

La comparación principal debe usar casos de una empresa: catálogo de clientes, catálogo de productos, resumen de facturas, detalle de datos de factura y catálogo de variaciones.

```bash
./run.sh all
SEED_N=10000 ./run.sh seed
./run.sh validate-enterprise
```

El validador ejecuta los cinco escenarios y falla si REST o GraphQL tienen errores o devuelven distinta cantidad de registros. Los benchmarks generales siguen disponibles como análisis complementarios.

## Detener

```bash
./run.sh down
```

Los volúmenes de Kafka, Prometheus y Grafana se conservan.

```bash
./run.sh clean
```

El segundo comando elimina contenedores y volúmenes. Usarlo solamente cuando se quiera borrar el estado persistido.
