"""仅在服务器本机运行。签发一枚 24 小时有效的一次性邀请码。"""
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256

from ..common import config


def create() -> str:
    path = config.data("auth") / "auth.db"
    if not path.is_file():
        raise SystemExit("请先启动真实登录服务")
    group = config.group()
    with closing(sqlite3.connect(path)) as db, db:
        if db.execute("SELECT id FROM team").fetchone() != (group,):
            raise SystemExit("课题组与数据目录不匹配")
        code = secrets.token_urlsafe(24)
        expiry = datetime.now(timezone.utc) + timedelta(hours=24)
        db.execute("INSERT INTO invites(digest,team,expires_at) VALUES(?,?,?)",
                   (sha256(code.encode()).hexdigest(), group, expiry.isoformat()))
    return code


if __name__ == "__main__":
    print(create())
