"""跟课题组服务器说话。只用标准库。都是会等的函数，link.py 放到线程里调。"""
import hashlib
import ipaddress
import json
import shutil
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import quote, urlsplit

from ..tools import Refused


class Down(OSError):
    """连不上，等一会儿再试"""


class Said(Refused):
    """服务器说不行。原因直接给人看"""

    def __init__(self, status: int, why: str):
        super().__init__(why)
        self.status = status


def tidy(url: str) -> str:
    """服务器地址。密码和 key 要从这里过，公网上必须是 https"""
    url = url.strip().rstrip("/")
    if "://" not in url:
        host = url.split("/")[0].rsplit(":", 1)[0].strip("[]")
        url = f"{'http' if _near(host) else 'https'}://{url}"
    at = urlsplit(url)
    if at.scheme not in ("http", "https") or not at.hostname or at.username or at.query or at.fragment:
        raise Refused("服务器地址不对")
    if at.scheme == "http" and not _near(at.hostname):
        raise Refused("外网的服务器地址要用 https 开头")
    return url


def _near(host: str) -> bool:
    """本机，或者同一个局域网"""
    if host == "localhost" or host.endswith(".local"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private


class _Stay(urllib.request.HTTPRedirectHandler):
    """不跟着跳转，免得凭证被带到别处"""

    def redirect_request(self, *_):
        return None


class Client:
    """refresh 变了就叫 saved，让外面存好"""

    def __init__(self, url: str, refresh: str = "", saved=lambda refresh: None):
        self.url, self.refresh, self._saved = tidy(url), refresh, saved
        self.person: dict | None = None
        self._token, self._until, self._lock = "", 0.0, threading.Lock()
        self._open = urllib.request.build_opener(_Stay())

    def _send(self, method: str, path: str, body=None, head: dict | None = None, wait: float = 20):
        """返回打开的回应，用完要关"""
        try:
            return self._open.open(urllib.request.Request(self.url + path, body, head or {}, method=method), timeout=wait)
        except urllib.error.HTTPError as e:
            with e:
                try:
                    why = str(json.loads(e.read(65536))["error"])
                except (ValueError, KeyError, TypeError, OSError):
                    why = "服务器出错了"
            if e.code >= 500:
                raise Down(why) from None
            raise Said(e.code, why) from None
        except (urllib.error.URLError, socket.timeout, ssl.SSLError, OSError, ValueError) as e:
            raise Down("连不上服务器") from e

    def _json(self, method: str, path: str, data: dict | None = None, head: dict | None = None, wait: float = 20) -> dict:
        with self._send(method, path, None if data is None else json.dumps(data, ensure_ascii=False).encode(), {"content-type": "application/json", **(head or {})}, wait) as r:
            try:
                return json.loads(r.read() or b"{}")
            except (OSError, ValueError) as e:
                raise Down("服务器没说完就断了") from e

    # ---------- 登录 ----------

    def _take(self, got: dict) -> dict:
        self._token, self._until, self.person = got["token"], time.monotonic() + got["expires_in"] - 60, got["person"]
        self.refresh = got["refresh"]
        self._saved(self.refresh)
        return got

    def verify_group(self, group: str) -> None:
        result = self._json("GET", "/auth/group", wait=5)
        if not isinstance(result, dict) or result.get("group") != group:
            raise Said(403, "服务器与课题组 ID 不匹配")

    def login(self, person: str, password: str, group: str, invite: str | None = None, name: str | None = None) -> dict:
        with self._lock:
            self.verify_group(group)
            data = {"group": group, "person": person, "password": password}
            if invite is not None:
                if name is not None:
                    data["name"] = name
                return self._take(self._json("POST", "/auth/register", {**data, "invite": invite}))
            return self._take(self._json("POST", "/auth/login", data))

    def logout(self) -> None:
        with self._lock:
            if self.refresh:
                self._json("POST", "/auth/logout", {"refresh": self.refresh}, wait=5)

    def _mine(self) -> dict:
        """带上凭证。快过期了先续"""
        with self._lock:
            if time.monotonic() >= self._until:
                self._take(self._json("POST", "/auth/refresh", {"refresh": self.refresh}))
            return {"authorization": f"Bearer {self._token}"}

    def ask(self, method: str, path: str, data: dict | None = None, wait: float = 20) -> dict:
        return self._json(method, path, data, self._mine(), wait)

    # ---------- 文件 ----------

    def put(self, id: str, name: str, at: Path) -> None:
        with at.open("rb") as f:
            sha = hashlib.file_digest(f, "sha256").hexdigest()
            f.seek(0)
            head = {**self._mine(), "content-type": "application/octet-stream", "content-length": str(at.stat().st_size)}
            self._send("PUT", f"/files/{id}?name={quote(name)}&sha256={sha}", f, head, 600).close()

    def get(self, id: str, to: Path) -> None:
        """取到 to。内容对不上就当没取到"""
        with self._send("GET", f"/files/{id}", None, self._mine(), 600) as r, to.open("wb") as f:
            try:
                shutil.copyfileobj(r, f)
            except OSError as e:
                raise Down("取到一半断了") from e
            want = r.headers.get("X-Sha256", "")
        with to.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != want:
                raise Down("取到一半断了")
