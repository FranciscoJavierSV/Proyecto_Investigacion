# Prototipo Ray para el clúster de Macs

Esta rama agrega un primer piloto aislado para que se pueda evaluar Ray sin cambiar ni romper los servicios actuales.

## Qué está portado en este piloto

El endpoint agregado `GET /rest?size=...&offset=...` de `services/research-api` se expone ahora con Ray Serve. Cada llamada envía cinco consultas independientes de MongoDB como tareas Ray (`clientes`, `datosfacturas`, `facturas`, `productos` y `variaciones`), y combina los resultados con el mismo formato general de respuesta REST.

```text
Clientes y pruebas
        |
        v
Ray Serve (Mac coordinadora; puerto 8000)
        |
        +-- tarea Ray: consulta clientes ---------+
        +-- tarea Ray: consulta datosfacturas -----+
        +-- tarea Ray: consulta facturas ----------+--> MongoDB compartida
        +-- tarea Ray: consulta productos ---------+
        +-- tarea Ray: consulta variaciones -------+
                 (Macs trabajadoras)
```

## Cómo probarlo entre 3 y 5 Macs

Todas las Macs deben estar en una red privada confiable, poder comunicarse entre sí y alcanzar el mismo MongoDB. Instala una versión compatible de Python y luego, en **cada Mac**, desde la copia de este repositorio:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r services/ray/requirements.txt
```

Configura `MONGO_URI` y `CLIENTDB` en el entorno de **todas** las Macs, porque Ray Serve puede ubicar la réplica de la API en cualquier nodo. Usa los mismos valores en todas y no guardes credenciales en Git:

```bash
export MONGO_URI='mongodb://USUARIO:CLAVE@HOST:27017/?authSource=admin'
export CLIENTDB='baseDR'
```

En la Mac que será coordinadora, averigua su IP local y arranca Ray (ajusta `HEAD_IP` para usar la IP que verán las otras Macs):

```bash
ray start --head --node-ip-address=HEAD_IP --port=6379 --dashboard-host=0.0.0.0 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

En cada Mac trabajadora, reemplaza `HEAD_IP` por la IP de la coordinadora:

```bash
ray start --address=HEAD_IP:6379 --node-manager-port=8077 --object-manager-port=8076 --min-worker-port=10002 --max-worker-port=10100
```

En la coordinadora, activa el mismo entorno y arranca el servicio:

```bash
source .venv/bin/activate
cd services/ray
python serve.py
```

Prueba desde cualquier Mac de la red:

```bash
curl 'http://HEAD_IP:8000/health'
curl 'http://HEAD_IP:8000/rest?size=100&offset=0'
```

En el firewall de la red deben permitirse el puerto 6379 y el dashboard 8265 en la coordinadora, más los puertos de comunicación de nodos definidos arriba (8076, 8077 y 10002–10100) entre las Macs. No expongas el clúster Ray a Internet ni uses una red pública: este piloto no configura autenticación ni TLS.

Para detener un nodo, ejecuta `ray stop` en esa Mac. Para cerrar la aplicación con Ctrl+C, se apaga Ray Serve pero no el clúster completo.

## Qué falta para que reemplace toda la API

Este prototipo **no es todavía un reemplazo completo**: implementa únicamente el endpoint agregado REST y no replica GraphQL, las rutas REST por colección, las métricas/logs actuales ni los endpoints de inserción de `api-comparison`. Kafka, el consumer, los seeders, MongoDB, Prometheus y Grafana siguen como en el proyecto original. Tampoco se ha cambiado `docker-compose.yml`.

La prueba sirve para que el creador evalúe primero la distribución de consultas entre Macs y la compatibilidad con MongoDB. Si el enfoque se aprueba, los siguientes pasos serían portar y probar el resto de rutas y métricas a Ray Serve, y después decidir si la ingesta también se distribuye con tareas Ray. Para una comparación válida habría que usar los mismos datos, consultas, límites y carga; con tareas distribuidas el tiempo medido puede incluir la coordinación y comunicación de Ray.

## Variables de entorno

- `MONGO_URI`: obligatoria; debe funcionar desde la coordinadora y todas las trabajadoras.
- `CLIENTDB`: nombre de base MongoDB; predeterminado `baseDR`.
- `RAY_ADDRESS`: dirección del clúster para el proceso Serve; predeterminado `auto` (clúster local ya iniciado).
