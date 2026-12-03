"""Start the Ray Serve pilot on an existing Ray cluster."""

import os
import signal

import ray
from ray import serve

from app import application


if __name__ == "__main__":
    address = os.getenv("RAY_ADDRESS")
    if address and address not in ("local", "auto"):
        ray.init(address=address,
                 num_cpus=2,
                 object_store_memory=256 * 1024 * 1024)
    else:
        ray.init(num_cpus=2,
                 object_store_memory=256 * 1024 * 1024)
    serve.run(application, route_prefix="/")
    print("Research API: http://127.0.0.1:8000/research")
    print("Comparison API: http://127.0.0.1:8000/comparison")
    print("Presiona Ctrl+C para detener este proceso.")
    try:
        while True:
            signal.pause()
    except KeyboardInterrupt:
        serve.shutdown()
        ray.shutdown()
