"""各服务共用的几个设置。都能用环境变量改。"""
import os
import re
from pathlib import Path


def group() -> str:
    value = os.environ.get("SF_GROUP_ID", "local")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", value):
        raise ValueError("课题组 ID 格式不对")
    return value


PORTS = {"gateway": 8800, "auth": 8801, "vault": 8802, "files": 8803, "relay": 8804}
PEOPLE = {"pi": ("张老师", "mentor"), "jia": ("甲", "member"), "yi": ("乙", "member")}


def data(service: str) -> Path:
    """这个服务自己的目录，别的服务不许碰"""
    path = Path(os.environ.get("SF_SERVER_DATA") or "~/.scienceflow-server").expanduser() / service
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


def url(service: str) -> str:
    """去哪里找另一个服务。SF_AUTH_URL 这样的能改"""
    return (os.environ.get(f"SF_{service.upper()}_URL") or f"http://127.0.0.1:{PORTS[service]}").rstrip("/")
