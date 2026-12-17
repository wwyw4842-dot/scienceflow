"""在本机一起开关五个服务。"""
import argparse
import errno
import importlib.util
import ipaddress
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent


def dependencies():
    if all(importlib.util.find_spec(p) for p in ("cryptography", "httpx", "jwt", "starlette", "uvicorn", "argon2")):
        return
    folder = ROOT / ".venv"
    python = folder / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        subprocess.run([sys.executable, "-m", "venv", folder], check=True)
    subprocess.run([python, "-m", "pip", "install", "-r", ROOT / "services/requirements.txt"], check=True)
    os.execv(str(python), [str(python), *sys.argv])


def address(host, port):
    return f"http://[{host}]:{port}" if ":" in host else f"http://{host}:{port}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--auth", choices=("fake", "real"), default="fake")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8800)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("端口要在 1 到 65535 之间")
    try:
        local = ipaddress.ip_address(args.host).is_loopback
    except ValueError:
        local = args.host.lower() == "localhost"
    if not local and args.auth == "fake" and not os.environ.get("SF_FAKE_PASSWORD"):
        parser.error("给其他电脑用假登录时必须设置 SF_FAKE_PASSWORD，否则任何人都能登录")
    if args.auth == "real" and not (ROOT / "services/auth/main.py").is_file():
        parser.error("真实登录还没有写好，缺少 services/auth/main.py")
    dependencies()
    if os.name != "nt":
        os.umask(0o077)
    import httpx
    from services.common.config import PORTS

    ports = dict(PORTS, gateway=args.port)
    hosts = dict.fromkeys(ports, "127.0.0.1")
    hosts["gateway"] = args.host
    urls = {n: address(hosts[n], port) for n, port in ports.items()}
    if args.host in ("0.0.0.0", "::"):
        urls["gateway"] = address("::1" if args.host == "::" else "127.0.0.1", args.port)
    for name, port in ports.items():
        try:
            with socket.socket(socket.AF_INET6 if ":" in hosts[name] else socket.AF_INET) as sock:
                if os.name != "nt":
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                sock.bind((hosts[name], port))
                sock.listen()
        except OSError as e:
            reason = "端口已被占用" if e.errno == errno.EADDRINUSE else str(e)
            parser.error(f"{name} 无法启动，{hosts[name]}:{port} {reason}")
    if args.port in set(PORTS.values()) - {PORTS["gateway"]}:
        parser.error(f"gateway 端口 {args.port} 已分给其他服务")

    stopping = False
    children = {}

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", NO_PROXY="127.0.0.1,localhost,::1", no_proxy="127.0.0.1,localhost,::1")
    env.update({f"SF_{n.upper()}_URL": url for n, url in urls.items()})
    try:
        for name, port in ports.items():
            if stopping:
                return
            module = "auth_fake" if name == "auth" and args.auth == "fake" else name
            cmd = [sys.executable, "-m", "uvicorn", f"services.{module}.main:app",
                   "--host", hosts[name], "--port", str(port), "--no-access-log", "--no-proxy-headers",
                   "--log-level", "warning", "--timeout-graceful-shutdown", "2"]
            child_env = env.copy()
            if name != "vault":
                child_env.pop("SF_VAULT_KEY", None)
            if name != "auth":
                child_env.pop("SF_FAKE_PASSWORD", None)
            children[name] = subprocess.Popen(cmd, cwd=ROOT, env=child_env,
                creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0)
        pending = set(ports)
        deadline = time.monotonic() + 30
        with httpx.Client(timeout=1, trust_env=False) as client:
            while not stopping:
                for name, child in children.items():
                    if child.poll() is not None:
                        sys.exit(f"{name} 已退出，正在关闭其他服务")
                if pending:
                    for name in list(pending):
                        try:
                            response = client.get(urls[name] + "/health")
                        except httpx.HTTPError:
                            continue
                        if response.is_success and (status := response.json()).get("ok") and status.get("service") == name:
                            pending.remove(name)
                    if not pending:
                        print("ScienceFlow", address(args.host, args.port), flush=True)
                    elif time.monotonic() >= deadline:
                        sys.exit("启动超时，没开起来的服务有 " + "、".join(sorted(pending)))
                time.sleep(.15)
    finally:
        for child in children.values():
            if child.poll() is None:
                child.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGTERM)
        for child in children.values():
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    main()
