"""认人。登录服务用前半段发凭证，别的服务用 Identity 验凭证。

凭证是 EdDSA 签名的 JWT：只有登录服务有私钥，别的服务拿公钥就能验，不用回头去问。
约定全文在 services/auth/README.md。
"""
import asyncio
import json
import os
import secrets
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat, PublicFormat, load_pem_private_key
from starlette.requests import Request

from . import config
from .web import No

ISS, AUD, LASTS = "scienceflow-auth", "scienceflow", 3600
# 权限只在这里定一次
CAN = {"mentor": ("anchor.change", "final.sign", "keys.manage", "people.manage"), "member": ()}


@dataclass(frozen=True)
class Person:
    id: str
    name: str
    role: str
    can: tuple[str, ...]

    def show(self) -> dict:
        return {"id": self.id, "name": self.name, "role": self.role, "can": list(self.can)}

    def must(self, what: str) -> None:
        if what not in self.can:
            raise No(403, "只有张老师能做这件事")


# ---------- 登录服务用 ----------

def load_key(folder: Path) -> Ed25519PrivateKey:
    """签名用的私钥。第一次会生成，只有这个服务读得到"""
    at = folder / "signing.key"
    try:
        fd = os.open(at, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return load_pem_private_key(at.read_bytes(), None)
    key = Ed25519PrivateKey.generate()
    with os.fdopen(fd, "wb") as f:
        f.write(key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()))
    return key


def _kid(key: Ed25519PrivateKey) -> str:
    return key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()[:16]


def jwks(key: Ed25519PrivateKey) -> dict:
    return {"keys": [{**json.loads(jwt.algorithms.OKPAlgorithm.to_jwk(key.public_key())), "kid": _kid(key), "use": "sig", "alg": "EdDSA"}]}


def person(id: str, name: str, role: str) -> Person:
    return Person(id, name, role, CAN[role])


def sign(key: Ed25519PrivateKey, who: Person, lasts: int = LASTS) -> str:
    now = int(time.time())
    return jwt.encode({"iss": ISS, "aud": AUD, "sub": who.id, "name": who.name, "role": who.role, "can": list(who.can), "iat": now, "exp": now + lasts, "jti": secrets.token_hex(8)},
                      key, algorithm="EdDSA", headers={"kid": _kid(key)})


# ---------- 别的服务用 ----------

def check(token: str, keys: dict) -> Person:
    """keys：jwks 那一份。不对就抛 jwt.PyJWTError"""
    kid = jwt.get_unverified_header(token).get("kid")
    found = next((k for k in keys["keys"] if k.get("kid") == kid), None)
    if not found:
        raise jwt.InvalidKeyError("不认识这把钥匙")
    got = jwt.decode(token, jwt.PyJWK(found, "EdDSA").key, algorithms=["EdDSA"], issuer=ISS, audience=AUD, leeway=30, options={"require": ["exp", "iat", "sub", "iss", "aud"]})
    return Person(got["sub"], got["name"], got["role"], tuple(got["can"]))


class Identity:
    """who = Identity()；在接口里 person = await who(request)。公钥记着用，见到新的 kid 才再去拿"""

    def __init__(self, url: str | None = None):
        self._url, self._keys, self._at = url, {"keys": []}, float("-inf")
        self._lock = asyncio.Lock()

    def _fetch(self) -> dict:
        with urllib.request.urlopen(f"{self._url or config.url('auth')}/auth/jwks", timeout=5) as r:
            return json.load(r)

    async def __call__(self, r: Request) -> Person:
        kind, _, token = r.headers.get("authorization", "").partition(" ")
        if kind.lower() != "bearer" or not token:
            raise No(401, "要先登录")
        try:
            kid = jwt.get_unverified_header(token).get("kid")
        except jwt.PyJWTError:
            raise No(401, "登录过期了，再登录一次") from None
        known = lambda: any(k.get("kid") == kid for k in self._keys["keys"])
        if not known():
            async with self._lock:
                if not known() and time.monotonic() - self._at > 2:      # 乱写的 kid，不会让我们一直去问
                    try:
                        self._keys = await asyncio.to_thread(self._fetch)
                    except (OSError, ValueError):
                        raise No(503, "登录服务没开") from None
                    self._at = time.monotonic()
        try:
            return check(token, self._keys)
        except (jwt.PyJWTError, KeyError, ValueError):
            raise No(401, "登录过期了，再登录一次") from None
