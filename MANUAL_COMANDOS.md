# Manual de comandos

Este manual describe los comandos disponibles en la versión Docker y la variante distribuida Ray de la rama `ray`.

Nota: reemplaza `<ruta_del_proyecto>` por la ruta real del proyecto.

## 1. Preparar el entorno Docker

Comando:

```bash
cd <ruta_del_proyecto>
./run.sh setup
./run.sh check
```

Qué hace:

- Entra al proyecto.
- Crea `.env` desde `.env.example` si no existe.
- Comprueba Docker, Docker Compose y la configuración local.

Completa `.env` con la URI de MongoDB y las credenciales antes de iniciar servicios.

## 2. Iniciar Docker Compose

Arranque completo:

```bash
./run.sh all
```

Inicios por partes:

```bash
./run.sh core
./run.sh apis
./run.sh monitoring
```

Qué inicia:

- `core`: Kafka y consumer.
- `apis`: API Comparison y Research API.
- `monitoring`: Prometheus y Grafana.
- `all`: los servicios anteriores sin ejecutar el seeder.

Comprobar estado:

```bash
./run.sh test
./run.sh status
./run.sh ports
```

Servicios Docker:

- API Comparison: http://localhost:4000
- Research REST: http://localhost:4001/rest
- Research GraphQL: http://localhost:4001/graphql
- Consumer: http://localhost:9464
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3000

Consulta REST rápida:

```bash
curl -sS 'http://localhost:4001/rest/?size=1'
```

## 3. Generar datos en Docker

Ejecutar el seeder Node existente:

```bash
./run.sh seed
```

Ejemplo con un volumen pequeño:

```bash
SEED_N=10000 ./run.sh seed
```

No conviene generar datos masivos sin revisar el tamaño esperado de las colecciones y de los volúmenes locales.

## 4. Flujo recomendado: escenarios empresariales

Primero levanta, genera datos y ejecuta la validación automática:

```bash
./run.sh all
SEED_N=10000 ./run.sh seed
./run.sh validate-enterprise
```

Los resultados son válidos solo si REST y GraphQL responden sin errores y devuelven el mismo número de registros. Después puedes ejecutar cada escenario de forma separada:

```bash
./run.sh enterprise -e clientes-catalogo -n 30 -s 50
./run.sh enterprise -e productos-catalogo -n 30 -s 50
./run.sh enterprise -e facturas-resumen -n 30 -s 50
./run.sh enterprise -e datos-factura-resumen -n 30 -s 50
./run.sh enterprise -e variaciones-catalogo -n 30 -s 50
```

Los demás benchmarks son pruebas complementarias. No usarlos como única evidencia empresarial.

## 5. Pruebas y benchmarks Docker

Inserciones REST y GraphQL:

```bash
bash scripts/benchmark.sh 5
```

Consulta parametrizada:

```bash
./run.sh query rest -s 50
./run.sh query graphql -s 50 -f minimal
```

Opciones principales de `query`:

- `-s`, `--size`: registros devueltos.
- `-o`, `--offset`: desplazamiento.
- `-e`, `--endpoint`: `all`, `clientes`, `productos`, `facturas`, `datosfacturas` o `variaciones`.
- `-f`, `--fields`: proyección GraphQL.
- `--raw`: muestra el JSON completo.

Benchmark de inserciones equivalente (un cliente, mismos campos y valores por pareja, concurrencia 1 y orden aleatorio):

```bash
bash scripts/benchmark.sh 20
```

Benchmark comparativo de consultas:

```bash
./run.sh benchmark-queries -n 50 -s 100 -e clientes -f full -m paired
```

El modo `paired` fuerza concurrencia 1, agrega pares de calentamiento que no cuenta y aleatoriza qué protocolo va primero en cada pareja. `full` hace que GraphQL solicite la misma colección y todos los campos de su tipo. `minimal` es un escenario intencionalmente distinto para comparar el ahorro de payload, no para afirmar que ambos hicieron el mismo trabajo. Si el reporte indica conteos distintos, no interpretes la latencia como comparación equivalente.

Opciones principales:

- `-n`, `--requests`: consultas por arquitectura.
- `-s`, `--size`: registros por consulta.
- `-c`, `--concurrency`: solicitudes simultáneas (en `paired` se fija a 1; para una prueba de concurrencia separada usa Artillery).
- `-e`, `--endpoint`: colección REST.
- `-f`, `--fields`: campos GraphQL.
- `-m`, `--mode`: `paired` (recomendado) o `batch` (exploratorio: los protocolos se ejecutan en bloques y el orden puede sesgar).

Curva de escalabilidad:

```bash
./run.sh scalability --steps 10,50,100,500,1000 -n 5
```

Comparativa de over-fetching:

```bash
./run.sh overfetching -s 100 -n 10 -e clientes
```

Carga con Artillery:

```bash
DURATION=15 RATE=25 ./run.sh artillery
```

Ejecutar un escenario específico:

```bash
TARGET_URL=http://localhost:4001 DURATION=15 RATE=25 ./run.sh artillery run scripts/concurrencia-rest.yml
```

## 4g) Comparación por escenarios empresariales

Usa este comando para comparar pantallas reales con los mismos campos y el mismo número de registros:

```bash
./run.sh enterprise -e clientes-catalogo -n 30 -s 50
./run.sh enterprise -e productos-catalogo -n 30 -s 50
./run.sh enterprise -e facturas-resumen -n 30 -s 50
./run.sh enterprise -e datos-factura-resumen -n 30 -s 50
./run.sh enterprise -e variaciones-catalogo -n 30 -s 50
```

Escenarios disponibles:

- `clientes-catalogo`: lista empresarial con identificación, nombre, correo, RFC y estado.
- `productos-catalogo`: catálogo con nombre, descripción, precio, estado y variaciones.
- `facturas-resumen`: resumen de ventas sin datos internos innecesarios.
- `datos-factura-resumen`: detalle comercial usado en reportes y facturación.
- `variaciones-catalogo`: variantes visibles de productos y sus precios.

Cada ejecución alterna el orden de REST y GraphQL, excluye pares de calentamiento y rechaza la comparación si REST y GraphQL devuelven distintos registros.

## 6. Evidencia Docker

Generar el resumen agregado:

```bash
./run.sh aggregate
```

Ver el resumen:

```bash
less services/research-api/logs/metrics_summary.json
```

Ver la cola de logs:

```bash
./run.sh logs
```

Archivos y ubicaciones relevantes:

- Métricas y logs de Research: `services/research-api/logs/`
- Estadísticas del consumer: `data/stats.json`, `data/stats_histórico.jsonl` y `data/estadísticas/`
- Resultados de benchmark: `data/`
- Historial de Prometheus: volumen `prometheus_data`
- Estado de Grafana: volumen `grafana_data`
- Datos de Kafka: volumen `kafka_data`

## 7. Detener Docker

Detener sin borrar datos:

```bash
./run.sh down
```

Detener y eliminar volúmenes:

```bash
./run.sh clean
```

## 8. Preparar la variante Ray en 3 a 5 Macs

La variante está en la rama `ray`. Ray distribuye las tareas de APIs y generación de datos, pero conserva Kafka, MongoDB, Prometheus y Grafana como servicios separados.

Instalar el entorno Python en cada Mac:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r services/ray/requirements.txt
```

Configurar el entorno de todas las Macs:

```bash
export RAY_MONGO_URI='mongodb://USUARIO:CLAVE@HOST_ALCANZABLE:27017/?authSource=admin'
export CLIENTDB='baseDR'
export DB_NAME='baseDR'
```

`RAY_MONGO_URI` debe ser accesible desde cada nodo. Si no se define, Ray puede intentar usar `MONGO_URI`.

## 9. Crear el clúster Ray

Iniciar el nodo coordinador:

```bash
ray start --head --node-ip-address=HEAD_IP --port=6379 --dashboard-host=0.0.0.0 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

Iniciar cada trabajadora:

```bash
ray start --address=HEAD_IP:6379 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

Comprobar el estado:

```bash
ray status
```

Detener un nodo:

```bash
ray stop
```

## 10. Kafka externo para Ray

En la Mac donde corre Docker, configurar `.env`:

```text
KAFKA_EXTERNAL_HOST=IP_DE_LA_MAC
```

Levantar Kafka y el consumer:

```bash
docker compose --profile core up -d
```

Kafka seguirá usando el puerto interno `kafka:9092` para Docker y publica el listener externo `9094` para los workers Ray.

Permitir en el firewall:

- `6379`: coordinación Ray.
- `8265`: dashboard Ray.
- `9094`: Kafka externo.
- `8076`, `8077` y `10002-10100`: comunicación Ray.

No abrir estos puertos a Internet.

## 11. Generar datos con Ray

Desde la Mac coordinadora:

```bash
export KAFKA_BROKERS='HEAD_IP:9094'
export KAFKA_TOPIC='data'
export RAY_MONGO_URI='mongodb://USUARIO:CLAVE@HOST_ALCANZABLE:27017/?authSource=admin'
export RAY_SEED_WORKERS='4'
export SEED_N='500000'
source .venv/bin/activate
python services/ray/seed.py
```

Variables adicionales:

- `SEED_N_CLIENTES`: cantidad de clientes.
- `SEED_N_PRODUCTOS`: cantidad de productos.
- `SEED_N_FACTURAS`: cantidad de facturas.
- `SEED_BATCH`: tamaño de cada lote enviado a Kafka.
- `RAY_SEED_WORKERS`: número de tareas concurrentes Ray.
- `RAY_SEED_WAIT_TIMEOUT`: tiempo máximo de espera al consumer; predeterminado 3600 segundos.

El seeder Ray envía mensajes a Kafka. El consumer existente inserta lotes en MongoDB y escribe las mismas estadísticas y métricas que antes.

No ejecutar al mismo tiempo el seeder Ray y `./run.sh seed`.

## 12. Iniciar las APIs Ray

Desde la coordinadora:

```bash
source .venv/bin/activate
cd services/ray
python serve.py
```

URLs:

- Salud: `http://HEAD_IP:8000/health`
- Research REST: `http://HEAD_IP:8000/research/rest`
- Research GraphQL: `http://HEAD_IP:8000/research/graphql`
- Comparison REST: `http://HEAD_IP:8000/comparison/rest/insert/cliente`
- Comparison GraphQL: `http://HEAD_IP:8000/comparison/graphql`
- Métricas Research: `http://HEAD_IP:8000/research/metrics`
- Métricas Comparison: `http://HEAD_IP:8000/comparison/metrics`

Ejemplos:

```bash
curl 'http://HEAD_IP:8000/health'
curl 'http://HEAD_IP:8000/research/rest/clientes?size=100&offset=0'
curl 'http://HEAD_IP:8000/comparison/health'
```

Detener Ray Serve con `Ctrl+C`. Para detener todo Ray en una Mac:

```bash
ray stop
```

## 13. Ejecutar benchmarks contra Ray

Research API:

```bash
export RESEARCH_BASE_URL='http://HEAD_IP:8000/research'
./run.sh query graphql -s 20
./run.sh benchmark-queries -n 50 -s 100 -e clientes -f full -m paired
./run.sh scalability
./run.sh overfetching
```

API Comparison:

```bash
export COMPARISON_BASE_URL='http://HEAD_IP:8000/comparison'
bash scripts/benchmark.sh 20
bash scripts/stress_test.sh
```

Para una comparación representativa, usa los mismos datos, límites, concurrencia y número de muestras en Docker y Ray.

## 14. Secuencia recomendada Docker

```bash
./run.sh clean
./run.sh all
./run.sh test
./run.sh seed
bash scripts/benchmark.sh 5
./run.sh query rest -s 50
./run.sh benchmark-queries -n 50 -s 100 -e clientes -f full -m paired
./run.sh scalability
./run.sh overfetching
DURATION=15 RATE=25 ./run.sh artillery
./run.sh aggregate
```

## 15. Secuencia recomendada Ray

```bash
# En la Mac de Docker
docker compose --profile core up -d

# En las Macs Ray
ray start --address=HEAD_IP:6379

# En la coordinadora
export RAY_MONGO_URI='mongodb://USUARIO:CLAVE@HOST_ALCANZABLE:27017/?authSource=admin'
export KAFKA_BROKERS='HEAD_IP:9094'
python services/ray/seed.py
cd services/ray
python serve.py

# En otra terminal de la coordinadora
export RESEARCH_BASE_URL='http://HEAD_IP:8000/research'
./run.sh benchmark-queries -n 50 -s 100 -e clientes -f full -m paired
./run.sh scalability
./run.sh overfetching
```

## Fin del manual