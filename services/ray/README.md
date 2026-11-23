# Migración de APIs a Ray Serve

Esta rama porta a Python las dos APIs Node.js del proyecto y las expone como aplicaciones Ray Serve. También agrega un seeder distribuido Ray. Las implementaciones Node.js originales siguen disponibles; Kafka, el consumer y topic-init se conservan.

## Mapa de la versión Ray

```text
Clientes / pruebas
        |
        v
Ray Serve (ingress HTTP; puerto 8000)
        |                                       |
        +-- Research REST y GraphQL             +-- API Comparison REST/GraphQL
        |      |                                      |
        +------|-- tareas Ray de lectura ------------|--> MongoDB compartida
               |                                      |
               +-- métricas y logs por nodo ----------+
          Mac coordinadora + Macs trabajadoras

Seeder Ray (tareas distribuidas) --> Kafka --> consumer Node.js --> MongoDB
```

## Cómo probarlo entre 3 y 5 Macs

Todas las Macs deben estar en una red privada confiable, poder comunicarse entre sí y alcanzar el mismo MongoDB. Instala una versión compatible de Python y luego, en **cada Mac**, desde la copia de este repositorio:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r services/ray/requirements.txt
```

Configura `RAY_MONGO_URI`, `CLIENTDB` y `DB_NAME` en el entorno de **todas** las Macs, porque Ray puede ejecutar réplicas y tareas en cualquier nodo. `RAY_MONGO_URI` debe ser accesible desde cada Mac; si no está definida, Ray usa `MONGO_URI`. Usa los mismos valores en todas y no guardes credenciales en Git:

```bash
export MONGO_URI='mongodb://USUARIO:CLAVE@HOST:27017/?authSource=admin'
export RAY_MONGO_URI='mongodb://USUARIO:CLAVE@HOST_ALCANZABLE:27017/?authSource=admin'
export CLIENTDB='baseDR'
export DB_NAME='baseDR'
```

En la Mac que será coordinadora, averigua su IP local y arranca Ray (ajusta `HEAD_IP` para usar la IP que verán las otras Macs):

```bash
ray start --head --node-ip-address=HEAD_IP --port=6379 --dashboard-host=0.0.0.0 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

En cada Mac trabajadora, reemplaza `HEAD_IP` por la IP de la coordinadora:

```bash
ray start --address=HEAD_IP:6379 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

## Generar datos con Ray

Kafka y el consumer siguen en Docker; las cinco etapas (`clientes`, `productos`, `variaciones`, `facturas` y `datosfacturas`) se distribuyen como tareas Ray. Así se conserva el topic y el consumer que escribe lotes en MongoDB y produce las estadísticas actuales.

En la Mac donde corre Docker, configura `KAFKA_EXTERNAL_HOST` en `.env` con su IP de la red privada y levanta el perfil core. El listener interno `kafka:9092` queda para Compose; el listener externo `9094` permite que los workers Ray se conecten desde otras Macs. La URI Mongo para Ray debe usar un host accesible desde las Macs, no un nombre exclusivo de Docker como `host.docker.internal`.

```bash
docker compose --profile core up -d
```

En la Mac coordinadora, activa el entorno Python y ejecuta el seeder con el clúster ya iniciado:

```bash
export KAFKA_BROKERS='HEAD_IP:9094'
export KAFKA_TOPIC='data'
export RAY_MONGO_URI='mongodb://USUARIO:CLAVE@HOST_ALCANZABLE:27017/?authSource=admin'
export RAY_SEED_WORKERS='4'
export SEED_N='500000'
source .venv/bin/activate
python services/ray/seed.py
```

Configura `DB_NAME` y los valores `SEED_N_CLIENTES`, `SEED_N_PRODUCTOS`, `SEED_N_FACTURAS`, `SEED_BATCH` según el `.env` usado por el consumer. El seeder espera a que el consumer confirme las inserciones de cada etapa antes de generar la etapa que depende de esos datos. No lances a la vez el seeder Ray y el seeder original de Compose.

En la coordinadora, activa el mismo entorno y arranca el servicio:

```bash
source .venv/bin/activate
cd services/ray
python serve.py
```

Prueba desde cualquier Mac de la red:

```bash
curl 'http://HEAD_IP:8000/health'
curl 'http://HEAD_IP:8000/research/rest?size=100&offset=0'
curl 'http://HEAD_IP:8000/research/rest/clientes?size=100&offset=0'
curl 'http://HEAD_IP:8000/comparison/health'
```

### Rutas portadas

- Research REST: `GET /research/rest`, y las colecciones `/research/rest/clientes`, `/productos`, `/facturas`, `/datosfacturas` y `/variaciones`.
- Research GraphQL: `POST /research/graphql`; conserva `obtenerDataset(input)` y la proyección de campos consultados.
- API Comparison REST: `POST /comparison/rest/insert/cliente`, `/producto` y `/factura`.
- API Comparison GraphQL: `POST /comparison/graphql`; conserva `ping` y las mutaciones `insertCliente`, `insertProducto` e `insertFactura`.
- Métricas: `/research/metrics` y `/comparison/metrics` exponen las métricas Prometheus reunidas por proceso.

La URL base de Research cambia a `http://HEAD_IP:8000/research`; la de Comparison a `http://HEAD_IP:8000/comparison`. Los scripts de benchmark pueden usar esas bases sin alterar sus valores predeterminados:

```bash
export RESEARCH_BASE_URL='http://HEAD_IP:8000/research'
node scripts/query.js graphql -s 20
node scripts/benchmark_queries.js -n 20 -e all

export COMPARISON_BASE_URL='http://HEAD_IP:8000/comparison'
bash scripts/benchmark.sh 20
```

En el firewall de la red deben permitirse 6379 y el dashboard 8265 en la coordinadora, 9094 en la Mac con Kafka y los puertos de comunicación Ray definidos arriba (8076, 8077 y 10002–10100) entre las Macs. No expongas el clúster Ray ni el listener Kafka a Internet ni uses una red pública: esta configuración de evaluación no configura autenticación ni TLS.

Para detener un nodo, ejecuta `ray stop` en esa Mac. Para cerrar la aplicación con Ctrl+C, se apaga Ray Serve pero no el clúster completo.

## Alcance y cosas que siguen iguales

Las dos superficies de API mencionadas arriba ya tienen su implementación Ray, incluida la lectura paralela por colecciones, las inserciones REST/GraphQL, los endpoints de métricas y el registro local JSONL/texto. Se agruparon bajo los prefijos `/research` y `/comparison` porque comparten un listener Ray Serve en el puerto 8000. El ingress usa una réplica para mantener consistentes las métricas de proceso; las consultas y la generación de datos se distribuyen entre los nodos Ray.

Kafka, consumer y topic-init siguen ejecutándose con Node.js y Docker Compose; MongoDB sigue siendo externa. El seeder original de Node sigue disponible, pero para generar datos distribuidos se usa `services/ray/seed.py`. No se migraron Prometheus ni Grafana. El archivo Compose y las URLs antiguas continúan disponibles en el flujo original. Si Prometheus corre en Docker, verifica que pueda acceder a la IP de la Mac coordinadora.

Para que Prometheus scrapee esta versión Ray, agrega dos jobs apuntando a la IP de la Mac coordinadora:

```yaml
- job_name: research-ray
        metrics_path: /research/metrics
        static_configs:
                - targets: ["HEAD_IP:8000"]

- job_name: comparison-ray
        metrics_path: /comparison/metrics
        static_configs:
                - targets: ["HEAD_IP:8000"]
```

Ray distribuye las cinco lecturas MongoDB entre workers, pero todas consultan la misma base compartida. Eso no garantiza una mejora: el cuello de botella puede seguir siendo MongoDB y la coordinación añade tiempo. Hay que comparar con los mismos datos y cargas. Los logs se guardan por nodo en `~/.ray-project-logs`; para reunirlos, configura `RAY_METRICS_DIR` como carpeta compartida accesible desde todos los nodos.

## Variables de entorno

- `RAY_MONGO_URI`: URI Mongo accesible desde todas las Macs; si falta, se usa `MONGO_URI`.
- `MONGO_URI`: URI de respaldo para MongoDB.
- `CLIENTDB`: nombre de base MongoDB; predeterminado `baseDR`.
- `DB_NAME`: nombre usado por la API Comparison; predeterminado `baseDR`.
- `RAY_ADDRESS`: dirección del clúster para el proceso Serve; predeterminado `auto` (clúster local ya iniciado).
- `RAY_METRICS_DIR`: carpeta para logs; predeterminada `~/.ray-project-logs` en cada Mac.
- `KAFKA_BROKERS`: broker disponible para las tareas seed Ray, por ejemplo `HEAD_IP:9094`.
- `RAY_SEED_WORKERS`: tareas de generación simultáneas; por defecto usa los CPUs disponibles en el clúster.
- `RAY_SEED_WAIT_TIMEOUT`: máximo de espera a que el consumer inserte cada etapa; predeterminado 3600 segundos.
