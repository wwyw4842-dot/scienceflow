"""只连本机。每次用新的目录和端口。"""
import hashlib
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import httpx

from services.auth import contract


def item(kind="event", **data):
    return dict(id=str(uuid4()), kind=kind, data=data)


class Services(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        names = dict(auth="auth_fake", vault="vault", files="files", relay="relay", gateway="gateway")
        sockets = [socket.socket() for _ in names]
        for s in sockets:
            s.bind(("127.0.0.1", 0))
        ports = {n: s.getsockname()[1] for n, s in zip(names, sockets)}
        for s in sockets:
            s.close()
        urls = {n: f"http://127.0.0.1:{p}" for n, p in ports.items()}
        cls.auth = urls["auth"]
        env = {k: v for k, v in os.environ.items() if not k.startswith("SF_")}
        env.update({f"SF_{n.upper()}_URL": url for n, url in urls.items()})
        env.update(SF_SERVER_DATA=temp.name, SF_PACKAGES=temp.name, SF_MAX_FILE_MB="1",
                   NO_PROXY="127.0.0.1", no_proxy="127.0.0.1")
        cls.children = {}
        cls.addClassCleanup(cls.stop)
        for n, module in names.items():
            cls.children[n] = subprocess.Popen([sys.executable, "-B", "-m", "uvicorn", f"services.{module}.main:app",
                "--port", str(ports[n]), "--no-access-log", "--no-proxy-headers", "--log-level", "warning"],
                cwd=Path(__file__).resolve().parents[1], env=env)
        cls.web = httpx.Client(base_url=urls["gateway"], trust_env=False)
        cls.addClassCleanup(cls.web.close)
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            try:
                if cls.web.get("/health").is_success:
                    break
            except httpx.ConnectError:
                time.sleep(.05)
                continue
            time.sleep(.05)
        else:
            raise RuntimeError("服务没开起来")
        cls.headers = {}
        for p in ("pi", "jia", "yi"):
            login = cls.web.post("/auth/login", json=dict(person=p, password="test-password"))
            cls.headers[p] = {"Authorization": "Bearer " + login.raise_for_status().json()["token"]}

    @classmethod
    def stop(cls):
        for child in cls.children.values():
            child.terminate()
        for child in cls.children.values():
            try:
                child.wait(3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()

    def call(self, method, path, person="jia", code=200, **kwargs):
        headers = self.headers[person] | kwargs.pop("headers", {})
        result = self.web.request(method, path, headers=headers, **kwargs)
        self.assertEqual(result.status_code, code)
        return result

    def test_auth(self):
        with patch.dict(os.environ, SF_TEST_PI="test-password", SF_TEST_JIA="test-password", no_proxy="127.0.0.1"):
            self.assertEqual([name for name, ok in contract.run(self.auth, shared=True) if not ok], [])

    def test_keys(self):
        key = uuid4().hex
        self.call("GET", "/keys", code=403)
        self.call("PUT", "/keys/jia", code=403, json=dict(key=key))
        self.call("PUT", "/keys/jia", "pi", 422, json=dict(key=key + " "))
        result = self.call("PUT", "/keys/jia", "pi", json=dict(key=key))
        self.assertNotIn(key, result.text)
        self.assertEqual(result.json()["tail"], key[-4:])
        self.assertEqual(len(self.call("GET", "/keys", "pi").json()["keys"]), 3)
        self.call("PUT", "/keys/yi", "pi", 422, json=dict(key=key))
        self.call("POST", "/keys/claim", "pi", 404)
        got = self.call("POST", "/keys/claim")
        self.assertEqual(got.json()["key"], key)
        self.assertEqual(got.headers["cache-control"], "no-store")
        db = self.root / "vault/vault.db"
        self.assertTrue(db.is_file())
        for path in db.parent.glob("vault.db*"):
            self.assertNotIn(key.encode(), path.read_bytes())
        self.call("DELETE", "/keys/jia", "pi")
        self.call("POST", "/keys/claim", code=404)

    def test_files(self):
        path = "/files/f123456789abc"
        def put(data, person="jia", code=200):
            params = dict(name="记录.txt", sha256=hashlib.sha256(data).hexdigest())
            return self.call("PUT", path, person, code, params=params, content=data).json()
        data = b"abcdef"
        self.call("PUT", path, code=422, params=dict(name="a", sha256="0"*64), content=data)
        self.call("PUT", path, code=413, params=dict(name="a", sha256="0"*64), content=b"x"*1048577)
        self.assertFalse(list((self.root / "files/blobs").iterdir()))
        self.assertEqual(put(data), put(data))
        put(data, "yi", 409)
        put(b"changed", code=409)
        self.call("DELETE", path, "yi", 403)
        self.assertEqual(self.call("HEAD", path).headers["content-length"], "6")
        part = self.call("GET", path, "yi", 206, headers={"Range": "bytes=1-3"})
        self.assertEqual(part.content, b"bcd")
        self.assertEqual(part.headers["x-sha256"], hashlib.sha256(data).hexdigest())
        self.assertIn("filename*=", part.headers["content-disposition"])
        self.call("DELETE", path, code=204)
        self.call("HEAD", path, code=404)
        put(data, code=409)

    def post(self, *items, person="jia"):
        return self.call("POST", "/relay", person, json=dict(items=items)).json()

    def test_concurrent(self):
        before = self.call("GET", "/relay").json()["last"]
        common = item()
        with ThreadPoolExecutor(8) as pool:
            batches = list(pool.map(lambda i: self.post(common, item(i=i), item(i=i))["items"], range(16)))
        for a, b, c in batches:
            self.assertEqual(a["seq"], before+1)
            self.assertEqual(c["seq"], b["seq"]+1)
        rows = self.call("GET", f"/relay?after={before}").json()["items"]
        self.assertEqual([x["seq"] for x in rows], list(range(before+1, before+34)))

    def test_rules(self):
        def act(t, p="jia", **extra):
            return item("act", type=t, **{"as": p}, **extra)
        bad = [act(t) for t in ("changeAnchor", "decideAnchor", "restoreAnchors", "signoff")]
        bad.extend([{**act("message"), "to": "nobody"}, act("edit", "yi"), item("other"), item(text="a"*262144)])
        good = act("ideaAdd")
        result = self.post(good, *bad, item() | {"who": "pi"})
        self.assertEqual([x["id"] for x in result["refused"]], [x["id"] for x in bad])
        a, b = result["items"]
        self.assertEqual(a["seq"]+1, b["seq"])
        self.assertEqual(self.call("GET", f"/relay?after={a['seq']}").json()["items"][0]["who"], "jia")
        self.assertFalse(self.post(act("signoff", "pi"), person="pi")["refused"])

    def test_wait(self):
        last = self.call("GET", "/relay").json()["last"]
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(self.call, "GET", f"/relay?after={last}&wait=4")
            time.sleep(.2)
            self.assertFalse(future.done())
            event = item()
            self.post(event)
            self.assertEqual(future.result(2).json()["items"][0]["id"], event["id"])

    def test_limits(self):
        self.call("POST", "/relay", code=413, json={"items": [item()] * 201})
        last = self.call("GET", "/relay").json()["last"]
        for size in (200, 200, 101):
            self.post(*(item() for _ in range(size)))
        page = self.call("GET", f"/relay?after={last}").json()
        self.assertEqual(len(page["items"]), 500)
        self.assertEqual(page["last"], last + 501)
        self.assertEqual(page["items"][-1]["seq"], last + 500)

    def test_gateway(self):
        self.assertEqual(len(self.web.get("/health").json()["services"]), 5)
        self.assertEqual(self.web.get("/keys").status_code, 401)
        for system in ("mac", "windows"):
            html = self.web.get("/", headers={"User-Agent": system.title()}).text
            self.assertEqual(html.split("/download/")[1].split('"')[0], system)
            path = "/download/" + system
            self.assertEqual(self.web.get(path).status_code, 404)
            (self.root / f"ScienceFlow-{system}.zip").write_bytes(b"zip")
            self.assertEqual(self.web.get(path).content, b"zip")
