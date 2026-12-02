# Manual de usuario

## Objetivo

Este manual explica cómo preparar y usar el proyecto para una presentación. La rama actual conserva dos formas de ejecución:

- **Docker Compose:** ejecución normal, recomendada para demostrar el proyecto completo sin modificar la arquitectura original.
- **Ray:** variante experimental distribuida para ejecutar las APIs y tareas de datos en varias Macs.

La opción Docker usa Kafka, un consumer, MongoDB, las APIs REST/GraphQL y el monitoreo. Ray no sustituye de forma automática a MongoDB, Kafka, Prometheus ni Grafana.

## Preparar el despliegue Docker

1. Abrir una terminal y entrar a la carpeta del proyecto:

```bash
cd <ruta_del_proyecto>
```

2. Crear el archivo de configuración si todavía no existe:

```bash
./run.sh setup
```

3. Completar `.env` con la dirección real de MongoDB y las credenciales necesarias. No incluir `.env` ni contraseñas en capturas o archivos compartidos.

4. Validar Docker y Compose:

```bash
./run.sh check
```

5. Levantar el proyecto completo:

```bash
./run.sh all
```

Este comando inicia Kafka, el consumer, las APIs, Prometheus y Grafana. Solo inicia el seeder cuando se solicita explícitamente.

## Comprobar el despliegue Docker

Ejecutar:

```bash
./run.sh test
```

Comprobaciones útiles:

- Grafana: http://localhost:3000
- Prometheus: http://localhost:9090
- API Comparison: http://localhost:4000
- Research REST: http://localhost:4001/rest
- Research GraphQL: http://localhost:4001/graphql
- Métricas del consumer: http://localhost:9464/metrics
- Métricas de Research: http://localhost:4001/metrics

Una consulta REST rápida:

```bash
curl -sS 'http://localhost:4001/rest/?size=1'
```

## Cargar datos

Después de levantar Kafka y el consumer, generar datos una vez:

```bash
./run.sh seed
```

También se puede configurar el volumen:

```bash
SEED_N=10000 ./run.sh seed
```

Para una presentación conviene usar primero una cantidad pequeña y revisar los resultados antes de aumentar el volumen.

## Ejecutar comparativas y carga

Prueba breve de inserciones REST y GraphQL:

```bash
bash scripts/benchmark.sh 5
```

Este benchmark ejecuta parejas secuenciales de inserción con los mismos valores, alterna el orden y reporta errores. Es la prueba principal para comparar una inserción REST contra una GraphQL equivalente.

Consulta única:

```bash
./run.sh query rest -s 50
./run.sh query graphql -s 50
```

Benchmark comparativo de consultas equivalentes:

```bash
./run.sh benchmark-queries -n 50 -s 100 -e clientes -f full -m paired
```

`paired` usa concurrencia uno, alterna aleatoriamente el orden y descarta pares de calentamiento. `full` consulta la misma colección con todos los campos disponibles en GraphQL. `minimal` reduce a propósito los campos y debe presentarse como una prueba distinta de over-fetching, no como una comparación de igual carga. Revisa que el informe indique cero conteos distintos y cero errores antes de interpretar el resultado.

Prueba de escalabilidad:

```bash
./run.sh scalability
```

Prueba de over-fetching:

```bash
./run.sh overfetching
```

Prueba de carga con Artillery:

```bash
DURATION=15 RATE=25 ./run.sh artillery
```

## Evidencia generada

Después de ejecutar pruebas:

- Métricas y logs de las APIs: `services/research-api/logs/`
- Resumen agregado: `services/research-api/logs/metrics_summary.json`
- Historial JSONL: `data/stats_histórico.jsonl`
- Estadísticas por ejecución: `data/estadísticas/`
- Reportes de benchmarks y carga: `data/`
- Series históricas: volumen Docker `prometheus_data`
- Estado de Grafana: volumen Docker `grafana_data`
- Datos de Kafka: volumen Docker `kafka_data`

Generar el resumen agregado:

```bash
./run.sh aggregate
```

Verificar targets de Prometheus:

```bash
curl -sS http://localhost:9090/api/v1/targets
```

## Usar la variante Ray

La variante Ray está en la rama `ray`. No reemplaza automáticamente el despliegue Docker. Distribuye las consultas y el seeder de datos, mientras conserva Kafka y MongoDB externos al clúster Ray.

Antes de usarla:

- Instalar Python y las dependencias indicadas en `services/ray/requirements.txt` en cada Mac.
- Tener las Macs en una red privada entre sí.
- Dar a todos los nodos acceso al mismo MongoDB y a Kafka.
- No compartir el clúster Ray ni el puerto Kafka por Internet.

### Inicio entre varias Macs

En todas las Macs:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r services/ray/requirements.txt
```

Definir las variables accesibles desde Ray en todas las Macs:

```bash
export RAY_MONGO_URI='mongodb://USUARIO:CLAVE@HOST_ALCANZABLE:27017/?authSource=admin'
export CLIENTDB='baseDR'
export DB_NAME='baseDR'
```

En la Mac coordinadora:

```bash
ray start --head --node-ip-address=HEAD_IP --port=6379 --dashboard-host=0.0.0.0 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

En cada Mac trabajadora:

```bash
ray start --address=HEAD_IP:6379 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

### Kafka y datos

En la Mac que ejecuta Docker, definir en `.env`:

```text
KAFKA_EXTERNAL_HOST=IP_DE_LA_MAC
```

Después levantar Kafka y el consumer:

```bash
docker compose --profile core up -d
```

Desde la coordinadora, iniciar la generación distribuida:

```bash
export KAFKA_BROKERS='HEAD_IP:9094'
export KAFKA_TOPIC='data'
export RAY_SEED_WORKERS='4'
export SEED_N='500000'
python services/ray/seed.py
```

El seeder Ray genera las cinco colecciones por etapas y espera a que el consumer existente termine de insertarlas en MongoDB.

### Iniciar las APIs Ray

Desde la coordinadora:

```bash
source .venv/bin/activate
cd services/ray
python serve.py
```

URLs principales:

- Salud general: `http://HEAD_IP:8000/health`
- Research REST: `http://HEAD_IP:8000/research/rest`
- Research GraphQL: `http://HEAD_IP:8000/research/graphql`
- Comparison REST: `http://HEAD_IP:8000/comparison/rest/insert/cliente`
- Comparison GraphQL: `http://HEAD_IP:8000/comparison/graphql`
- Métricas Research: `http://HEAD_IP:8000/research/metrics`
- Métricas Comparison: `http://HEAD_IP:8000/comparison/metrics`

Ejemplos:

```bash
curl 'http://HEAD_IP:8000/research/rest/clientes?size=100&offset=0'
curl 'http://HEAD_IP:8000/comparison/health'
```

Los benchmarks existentes pueden dirigirse a Ray:

```bash
export RESEARCH_BASE_URL='http://HEAD_IP:8000/research'
node scripts/query.js graphql -s 20
node scripts/benchmark_queries.js -n 20 -e all

export COMPARISON_BASE_URL='http://HEAD_IP:8000/comparison'
bash scripts/benchmark.sh 20
```

## Ejecución empresarial recomendada

Para la comparación principal no ejecutar primero consultas generales a todas las colecciones. Levanta el proyecto, carga datos una vez y ejecuta el validador empresarial:

```bash
./run.sh all
SEED_N=10000 ./run.sh seed
./run.sh validate-enterprise
```

El validador prueba clientes, productos, facturas, datos de factura y variaciones. Alterna el orden de REST/GraphQL, excluye calentamiento y verifica el número de registros. Si aparece `ERROR` o `DISTINTOS`, detén la presentación y corrige o revisa ese escenario antes de comparar latencias.

## Detener servicios

Detener Docker sin borrar datos:

```bash
./run.sh down
```

Eliminar contenedores y volúmenes:

```bash
./run.sh clean
```

Detener Ray en una Mac:

```bash
ray stop
```

Detener la aplicación Serve con `Ctrl+C` en la terminal donde se inició `python serve.py`.
