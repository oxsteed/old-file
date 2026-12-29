#!/usr/bin/env python3
"""Loopback-only production bridge; the worker admission file is trusted root state.

Data service destinations remain static. Worker readiness selection fails closed
if the exact current/candidate inventory is invalid or not uniquely ready.
"""
import argparse
import importlib.util
import ipaddress
import json
import pathlib
import select
import socket
import socketserver
import subprocess
import threading
import time
import urllib.request

_spec = importlib.util.spec_from_file_location("worker_targets", pathlib.Path(__file__).with_name("two-host-worker-targets.py"))
admission = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(admission)
NET = "ox-prod-591-net"
ADMISSION_FILE = pathlib.Path("/var/lib/oxsteed-prod-591/worker-admission.json")
TARGETS = {55202: ("ox-prod-591-pg", 5432), 55203: ("ox-prod-591-redis", 6379),
           55204: (None, 5000), 55205: ("ox-prod-591-clam", 3310)}

def admitted(file=ADMISSION_FILE):
    try:
        return admission.validate(admission.read(file))
    except (OSError, ValueError):
        return ()

def resolve(names, network=NET, run=subprocess.check_output):
    allowed = set(names)
    running = set(run(["docker", "ps", "--format", "{{.Names}}"], text=True,
                      stderr=subprocess.DEVNULL, timeout=8).splitlines())
    inspect = sorted(allowed & running)
    rows = json.loads(run(["docker", "inspect", *inspect], stderr=subprocess.DEVNULL,
                          timeout=8)) if inspect else []
    out = {}
    for row in rows:
        name = row["Name"].lstrip("/")
        addr = row.get("NetworkSettings", {}).get("Networks", {}).get(network, {}).get("IPAddress")
        if name in allowed and row["State"]["Running"] and addr and ipaddress.ip_address(addr).is_private:
            out[name] = addr
    return out

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def worker_ready(address):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(f"http://{address}:5000/ready", timeout=1.5) as response:
        if response.status != 200:
            return False
        data = json.loads(response.read(65536))
    worker = data["checks"]["workers"]
    return data["status"] == "ready" and worker["ok"] is True and worker["mode"] == "combined"

def select_worker(ips, workers, probe=worker_ready):
    eligible = []
    for name in workers:
        addr = ips.get(name)
        if not addr:
            continue
        try:
            if probe(addr):
                eligible.append(addr)
        except Exception:
            continue
    return eligible[0] if len(eligible) == 1 else None

def serve(targets):
    lock = threading.Lock()
    current = {}
    limit = threading.BoundedSemaphore(64)
    fixed = {v[0] for v in targets.values() if v[0] is not None}
    def refresh():
        nonlocal current
        while True:
            try:
                new = resolve(fixed | set(admitted()))
            except Exception:
                new = {}
            with lock:
                current = new
            time.sleep(5)

    class Handler(socketserver.BaseRequestHandler):
        def handle(self):
            if not limit.acquire(blocking=False):
                return
            try:
                target, port = targets[self.server.server_address[1]]
                with lock:
                    ips = dict(current)
                # Read admission per connection: a removed candidate can no
                # longer be selected even if the Docker address cache is stale.
                ip = select_worker(ips, admitted()) if target is None else ips.get(target)
                if not ip:
                    return
                with socket.create_connection((ip, port), timeout=5) as upstream:
                    self.request.settimeout(None)
                    upstream.settimeout(None)
                    for s in (self.request, upstream):
                        s.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
                    while True:
                        readable, _, _ = select.select([self.request, upstream], [], [], 120)
                        for s in readable:
                            data = s.recv(65536)
                            if not data:
                                return
                            (upstream if s is self.request else self.request).sendall(data)
            except (OSError, KeyError):
                pass
            finally:
                limit.release()

    class Server(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    threading.Thread(target=refresh, daemon=True).start()
    servers = []
    for port in targets:
        server = Server(("127.0.0.1", port), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
    print("Private loopback-only bridge active", flush=True)
    threading.Event().wait()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker-only", action="store_true", required=True)
    parser.parse_args()
    # A new independent endpoint prevents restarting the legacy service that
    # carries the live PostgreSQL, Redis and scanner TCP streams.
    serve({55206: (None, 5000)})
