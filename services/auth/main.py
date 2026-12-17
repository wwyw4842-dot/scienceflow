"""真实登录服务。一次登录的所有续期口令共用一个 family。"""
import asyncio
import re
import secrets
import sqlite3
import unicodedata
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from hashlib import sha256

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from ..common import config
from ..common.identity import LASTS, Identity, jwks, load_key, person, sign
from ..common.web import HANDLERS, No, body, health

ROOT = config.data("auth")
GROUP = config.group()
KEY = load_key(ROOT)
HASHER = PasswordHasher()
PRIVATE = {"Cache-Control": "no-store"}


def stamp(**offset):
    return (datetime.now(timezone.utc) + timedelta(**offset)).isoformat()


@contextmanager
def transaction():
    with closing(sqlite3.connect(ROOT / "auth.db", timeout=15)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        yield db


def initialize():
    passwords = {}
    with transaction() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS people (
            id TEXT PRIMARY KEY, name TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('mentor', 'member')),
            password_hash TEXT, must_change INTEGER NOT NULL DEFAULT 1,
            disabled INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS sessions (
            refresh_hash TEXT PRIMARY KEY, family TEXT NOT NULL,
            person TEXT NOT NULL REFERENCES people(id), expires_at TEXT NOT NULL,
            used_at TEXT, revoked_at TEXT)""")
        db.execute("CREATE TABLE IF NOT EXISTS tries (person TEXT NOT NULL, ip TEXT NOT NULL, at TEXT NOT NULL)")
        # 改密码只带 JWT，按摘要找到要保留的这一次登录。
        db.execute("""CREATE TABLE IF NOT EXISTS access (
            digest TEXT PRIMARY KEY, family TEXT NOT NULL, expires_at TEXT NOT NULL)""")
        db.execute("CREATE TABLE IF NOT EXISTS team (id TEXT PRIMARY KEY)")
        team = db.execute("SELECT id FROM team").fetchone()
        if not team:
            db.execute("INSERT INTO team VALUES(?)", (GROUP,))
        elif team["id"] != GROUP:
            raise RuntimeError("该数据目录属于其他课题组，请检查 SF_GROUP_ID 和 SF_SERVER_DATA")
        db.execute("""CREATE TABLE IF NOT EXISTS research_ids (
            person TEXT PRIMARY KEY, public_id TEXT UNIQUE NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS invites (
            digest TEXT PRIMARY KEY, team TEXT NOT NULL, expires_at TEXT NOT NULL, used_by TEXT)""")
        for id, (name, role) in config.PEOPLE.items():
            if not db.execute("SELECT 1 FROM people WHERE id=?", (id,)).fetchone():
                passwords[id] = secrets.token_urlsafe(16)
                db.execute("INSERT INTO people(id,name,role,password_hash,updated_at) VALUES(?,?,?,?,?)",
                           (id, name, role, HASHER.hash(passwords[id]), stamp()))
    for id, password in passwords.items():
        print(f"{id} 临时密码 {password}", flush=True)


initialize()


class _Own(Identity):
    def _fetch(self):
        return jwks(KEY)


who = _Own()


def digest(value):
    return sha256(value.encode()).hexdigest()


def matches(row, password):
    if not row or not row["password_hash"] or row["disabled"]:
        return False
    try:
        return HASHER.verify(row["password_hash"], password)
    except VerifyMismatchError:
        return False


def issue(db, row, family):
    p = person(row["id"], row["name"], row["role"])
    token, refresh = sign(KEY, p), secrets.token_urlsafe(32)
    db.execute("DELETE FROM access WHERE expires_at<=?", (stamp(),))
    db.execute("INSERT INTO access VALUES(?,?,?)", (digest(token), family, stamp(seconds=LASTS + 30)))
    db.execute("INSERT INTO sessions(refresh_hash,family,person,expires_at) VALUES(?,?,?,?)",
               (digest(refresh), family, p.id, stamp(days=30)))
    return JSONResponse(dict(token=token, refresh=refresh, expires_in=LASTS, person=p.show(),
                             must_change=bool(row["must_change"])), headers=PRIVATE)


def authenticate(id, password, ip):
    with transaction() as db:
        db.execute("DELETE FROM tries WHERE at<=?", (stamp(minutes=-10),))
        counts = db.execute("SELECT sum(person=?),sum(ip=?) FROM tries", (id, ip)).fetchone()
        if any((n or 0) >= 5 for n in counts):
            raise No(429, "尝试太多次，请稍后再试")
        row = db.execute("SELECT * FROM people WHERE id=?", (id,)).fetchone()
        if matches(row, password):
            return issue(db, row, secrets.token_hex(16))
        db.execute("INSERT INTO tries VALUES(?,?,?)", (id, ip, stamp()))
    # 先提交失败记录，再报错。
    raise No(401, "账号或密码不对")


def checked_name(value):
    name = value.strip() if isinstance(value, str) else ""
    if not 1 <= len(name) <= 40 or not any(c.isalpha() for c in name):
        raise No(422, "姓名请填写 1 至 40 个字符，包含汉字或字母")
    if any(unicodedata.category(c)[0] not in "LM" and c not in " ·•・.'’‐‑-" for c in name):
        raise No(422, "姓名只能包含文字、空格和常用姓名标点")
    return name


def enroll(id, password, invite, name):
    if not re.fullmatch(r"[0-9]{1,32}", id):
        raise No(422, "学号只能填写 1 至 32 位数字")
    if len(password) < 8:
        raise No(422, "密码至少要有 8 位")
    with transaction() as db:
        # 消费、建号和签发在同一个写事务内，重复学号等失败会回滚邀请码。
        used = db.execute("""UPDATE invites SET used_by=? WHERE digest=? AND team=?
                             AND used_by IS NULL AND expires_at>?""", (id, digest(invite), GROUP, stamp()))
        if not used.rowcount:
            raise No(422, "邀请码无效、已使用或已过期")
        if db.execute("SELECT 1 FROM people WHERE id=?", (id,)).fetchone():
            raise No(409, "该学号已经注册，请直接登录")
        db.execute("""INSERT INTO people(id,name,role,password_hash,must_change,updated_at)
                      VALUES(?,?,'member',?,0,?)""", (id, name, HASHER.hash(password), stamp()))
        row = db.execute("SELECT * FROM people WHERE id=?", (id,)).fetchone()
        return issue(db, row, secrets.token_hex(16))


async def register(r: Request):
    b = await body(r, group=str, person=str, password=str, invite=str)
    if b["group"] != GROUP:
        raise No(403, "课题组不匹配")
    return await asyncio.to_thread(enroll, b["person"], b["password"], b["invite"],
                                   checked_name(b["name"]) if "name" in b else b["person"])


async def login(r: Request):
    b = await body(r, person=str, password=str)
    if b.get("group", GROUP) != GROUP:
        raise No(403, "课题组不匹配")
    ip = r.client.host
    if ip in ("127.0.0.1", "::1"):
        ip = r.headers.get("x-forwarded-for", ip)
    return await asyncio.to_thread(authenticate, b["person"], b["password"], ip)


def rotate(refresh, logout):
    with transaction() as db:
        key = digest(refresh)
        row = db.execute("""SELECT * FROM sessions JOIN people ON people.id=sessions.person
                            WHERE refresh_hash=?""", (key,)).fetchone()
        if row and (logout or row["used_at"]):
            db.execute("UPDATE sessions SET revoked_at=? WHERE family=? AND revoked_at IS NULL",
                       (stamp(), row["family"]))
        elif row and not row["disabled"] and not row["revoked_at"] and row["expires_at"] > stamp():
            db.execute("UPDATE sessions SET used_at=? WHERE refresh_hash=?", (stamp(), key))
            return issue(db, row, row["family"])
    if logout:
        return Response(status_code=204)
    raise No(401, "登录过期了，再登录一次")


async def refresh(r: Request):
    b = await body(r, refresh=str)
    return await asyncio.to_thread(rotate, b["refresh"], r.url.path.endswith("/logout"))


async def me(r: Request):
    p = await who(r)
    for_display = r.url.path == "/auth/profile"
    group = r.query_params.get("group") if for_display else GROUP
    name = None
    if r.method == "PUT":
        name = checked_name((await body(r, name=str))["name"])
    return await asyncio.to_thread(profile, p.id, r.headers["authorization"].partition(" ")[2], group, name, for_display)


def profile(uid, token, group, name, for_display):
    with active_member(uid, token, group) as db:
        if name is not None:
            db.execute("UPDATE people SET name=?,updated_at=? WHERE id=?", (name, stamp(), uid))
        row = db.execute("SELECT name,role FROM people WHERE id=?", (uid,)).fetchone()
    if for_display:
        display = display_name(uid, row["name"])
        return JSONResponse({"name": row["name"] if display == row["name"] else "", "display": display}, headers=PRIVATE)
    return JSONResponse(person(uid, row["name"], row["role"]).show(), headers=PRIVATE)


async def public(_: Request):
    return JSONResponse(jwks(KEY))


def change(id, old, new, token):
    with transaction() as db:
        row = db.execute("SELECT * FROM people WHERE id=?", (id,)).fetchone()
        if not matches(row, old):
            raise No(401, "账号或密码不对")
        if len(new) < 8:
            raise No(422, "密码至少要有 8 位")
        db.execute("UPDATE people SET password_hash=?,must_change=0,updated_at=? WHERE id=?",
                   (HASHER.hash(new), stamp(), id))
        db.execute("""UPDATE sessions SET revoked_at=? WHERE person=? AND revoked_at IS NULL
                      AND family IS NOT (SELECT family FROM access WHERE digest=?)""",
                   (stamp(), id, digest(token)))
    return Response(status_code=204)


async def password(r: Request):
    p = await who(r)
    b = await body(r, old=str, new=str)
    return await asyncio.to_thread(change, p.id, b["old"], b["new"], r.headers["authorization"].partition(" ")[2])


def manage(id, disabled):
    with transaction() as db:
        if not db.execute("SELECT 1 FROM people WHERE id=?", (id,)).fetchone():
            raise No(404, "没有这个人")
        if disabled is None:
            temporary = secrets.token_urlsafe(16)
            db.execute("UPDATE people SET password_hash=?,must_change=1,updated_at=? WHERE id=?",
                       (HASHER.hash(temporary), stamp(), id))
        else:
            db.execute("UPDATE people SET disabled=?,updated_at=? WHERE id=?", (disabled, stamp(), id))
        if disabled is not False:
            db.execute("UPDATE sessions SET revoked_at=? WHERE person=? AND revoked_at IS NULL", (stamp(), id))
    if disabled is None:
        return JSONResponse({"password": temporary}, headers=PRIVATE)
    return Response(status_code=204)


async def reset(r: Request):
    (await who(r)).must("people.manage")
    return await asyncio.to_thread(manage, r.path_params["id"], None)


async def disable(r: Request):
    p = await who(r)
    p.must("people.manage")
    disabled = (await body(r, disabled=bool))["disabled"]
    if disabled and p.id == r.path_params["id"]:
        raise No(409, "不能停用自己")
    return await asyncio.to_thread(manage, r.path_params["id"], disabled)


@contextmanager
def active_member(me, token, group):
    with transaction() as db:
        if group != GROUP or not db.execute("SELECT 1 FROM team WHERE id=?", (group,)).fetchone():
            raise No(403, "课题组不匹配")
        if not db.execute("""SELECT 1 FROM access JOIN sessions USING(family)
                             JOIN people ON people.id=sessions.person
                             WHERE digest=? AND person=? AND disabled=0 AND revoked_at IS NULL
                             AND used_at IS NULL AND sessions.expires_at>? AND access.expires_at>?""",
                          (digest(token), me, stamp(), stamp())).fetchone():
            raise No(401, "请重新登录")
        yield db


def display_name(uid, name):
    if name.strip() and not name.strip().isdecimal():
        return name.strip()
    # 同组内保持稳定，不传学号或可枚举的学号散列。
    tag = KEY.sign(f"member:{GROUP}:{uid}".encode()).hex()[:10]
    return "成员 " + tag.translate(str.maketrans("0123456789abcdef", "ABCDEFGHIJKLMNOP"))


def roster(me, token, group, research=False):
    with active_member(me, token, group) as db:
        rows = db.execute("SELECT id,name,role FROM people WHERE disabled=0 ORDER BY rowid").fetchall()
        if research:
            ids = dict(db.execute("SELECT person, public_id FROM research_ids"))
            for row in rows:
                uid = row["id"]
                if uid not in ids:
                    ids[uid] = secrets.token_hex(16)
                    db.execute("INSERT INTO research_ids VALUES(?,?)", (uid, ids[uid]))
    members = []
    for row in rows:
        uid = row["id"]
        member = dict(name=display_name(uid, row["name"]), role=row["role"], me=uid == me)
        if research:
            member["id"] = ids[uid]
        elif uid in config.PEOPLE:
            member["owner"] = uid
        members.append(member)
    return JSONResponse({"members": members}, headers=PRIVATE)


async def research(r: Request):
    p = await who(r)
    return await asyncio.to_thread(roster, p.id, r.headers["authorization"].partition(" ")[2],
                                   r.query_params.get("group"), True)


async def members(r: Request):
    p = await who(r)
    return await asyncio.to_thread(roster, p.id, r.headers["authorization"].partition(" ")[2], r.query_params.get("group"))


async def group_info(_: Request):
    return JSONResponse({"group": GROUP}, headers={"Cache-Control": "no-store"})


app = Starlette(exception_handlers=HANDLERS, routes=[
    Route("/auth/members", members),
    Route("/auth/research", research),
    Route("/auth/group", group_info),
    Route("/health", health("auth", fake=False)),
    Route("/auth/register", register, methods=["POST"]),
    Route("/auth/login", login, methods=["POST"]),
    Route("/auth/refresh", refresh, methods=["POST"]),
    Route("/auth/logout", refresh, methods=["POST"]),
    Route("/auth/profile", me, methods=["GET", "PUT"]),
    Route("/auth/me", me), Route("/auth/jwks", public),
    Route("/auth/password", password, methods=["POST"]),
    Route("/auth/people/{id}/reset", reset, methods=["POST"]),
    Route("/auth/people/{id}/disabled", disable, methods=["POST"]),
])
