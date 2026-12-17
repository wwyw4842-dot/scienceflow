"""Group projects. All updates and version inserts share one transaction."""
import asyncio
import base64
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from urllib.parse import quote
from uuid import uuid4

import httpx
from starlette.responses import JSONResponse, Response

from ..common import config
from ..common.identity import Identity
from ..common.web import No, body

identity = Identity()
MAX = 32 * 1024 * 1024


def validate(ok, message="请检查填写内容"):
    if not ok:
        raise No(422, message)


def label(value):
    validate(isinstance(value, str) and 0 < len(value.strip()) <= 200)
    validate(value.strip() not in (".", "..") and not any(
        ord(c) < 32 or c in '/\\:*?"<>|' for c in value), "名称含非法字符")
    return value.strip()


def find(items, key):
    for item in items:
        if item["id"] == key:
            return item
    raise No(404, "项目或记录不存在，或没有权限")


def update(db, p, actor, me, people, data):
    def field(key, required=True):
        value = data.get(key, "")
        validate(isinstance(value, str) and len(value) <= 12000 and (not required or value.strip()))
        return value.strip()

    def add(bucket, **fields):
        p[bucket].append(dict(id=uuid4().hex, by=me, at=now, **fields))

    now = datetime.now(timezone.utc).isoformat()
    op, key = data["op"], data.get("id")
    if op in ("create", "edit", "anchor", "removeAnchor", "folders", "rename", "removeFolder", "assign"):
        actor.must("anchor.change")
    if op in ("create", "edit"):
        members = data.get("members")
        validate(isinstance(members, list) and all(isinstance(x, str) and x in people for x in members))
        next_members = sorted(set(members + [me, p["owner"]]))
        p.update(title=field("title"), direction=field("direction", False), members=next_members)
        # 移除成员时自动释放其未定稿任务，防止成为孤儿任务
        for t in p.get("tasks", []):
            if t.get("person") and t["person"] not in next_members and t.get("state") != "已定稿":
                t["person"] = ""
                if t.get("state") in ("待执行", "进行中", "需调整"):
                    t["state"] = "待领取"
    elif op == "anchor":
        values = dict(kind=field("kind", False), text=field("text", False))
        if key:
            find(p["anchors"], key).update(**values)
        else:
            add("anchors", **values)
    elif op == "removeAnchor":
        p["anchors"].remove(find(p["anchors"], key))
    elif op in ("folders", "rename", "removeFolder"):
        folders = p["folders"]
        if op == "folders":
            names = data.get("names")
            validate(isinstance(names, list) and 0 < len(names) <= 100)
            for name in names:
                add("folders", name=label(name))
        elif op == "rename":
            find(folders, key)["name"] = label(data.get("name"))
        else:
            folders.remove(find(folders, key))
            for f in p["files"]:
                if f["folder"] == key:
                    f["folder"] = ""
        validate(len({f["name"].casefold() for f in folders}) == len(folders), "文件夹名称重复")
    elif op == "upload":
        folder = field("folder", False)
        if folder:
            find(p["folders"], folder)
        name = label(data.get("name"))
        try:
            raw = base64.b64decode(data["content"], validate=True)
        except (KeyError, ValueError, TypeError):
            raise No(422, "文件编码错误") from None
        validate(len(raw) <= MAX, "文件超过 32 MB")
        previous = [f for f in p["files"] if f["folder"] == folder and f["name"] == name]
        add("files", name=name, folder=folder, size=len(raw),
            series=previous[-1]["series"] if previous else uuid4().hex,
            version=max(f["version"] for f in previous) + 1 if previous else 1)
        db.execute("INSERT INTO versions VALUES(?,?,?)", (p["id"], p["files"][-1]["id"], raw))
    elif op == "assign":
        anchor, person = field("anchor", False), field("person", False)
        validate(not person or person in p["members"])
        title = find(p["anchors"], anchor)["kind"] if anchor else ""
        add("tasks", title=field("title"), anchor=anchor, source=title,
            person=person, state="待执行" if person else "待领取", history=[])
    elif op in ("claim", "progress", "submit", "return", "final"):
        task = find(p["tasks"], key)
        state = task["state"]
        files = data.get("files", [])
        validate(isinstance(files, list) and len(files) <= 100)
        for fid in files:
            find(p["files"], fid)
        if op in ("return", "final"):
            actor.must("final.sign")
            validate(state == "待审核")
        elif op == "claim":
            unassigned = (not task["person"] or task["person"] not in p["members"]) and state != "已定稿"
            validate(state == "待领取" or unassigned)
            task["person"] = me
        else:
            unassigned = not task["person"] or task["person"] not in p["members"]
            if task["person"] != me and not (unassigned and "anchor.change" in actor.can):
                raise No(403, "请由负责人操作")
            if unassigned and task["person"] != me:
                task["person"] = me
            validate(state in ("待执行", "进行中", "需调整"))
        task["state"] = {"claim": "进行中", "progress": "进行中", "submit": "待审核",
                         "return": "需调整", "final": "已定稿"}[op]
        task["history"].append(dict(by=me, at=now, state=task["state"], files=files,
                                    text=field("text", False)))
    elif op == "message":
        add("messages", text=field("text"))
    else:
        raise No(422, "不支持的操作")


def execute(db_path, group, actor, roster, data):
    people = {x["id"]: x["name"] for x in roster}
    me = next(x["id"] for x in roster if x["me"])
    op = data["op"]
    with closing(sqlite3.connect(db_path)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, team TEXT, snapshot TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS versions(project TEXT, id TEXT PRIMARY KEY, contents BLOB)")
        db.execute("BEGIN IMMEDIATE")
        projects = [json.loads(row[0]) for row in db.execute(
            "SELECT snapshot FROM projects WHERE team=?", (group,))]
        visible = [p for p in projects if me in p["members"]]
        selected = None
        if op == "create":
            selected = dict(id=uuid4().hex, owner=me, rev=0, anchors=[], files=[], folders=[], tasks=[], messages=[])
        elif data.get("project") or op != "list":
            selected = find(visible, data.get("project"))
        if op == "download":
            f = find(selected["files"], data.get("id"))
            raw = db.execute("SELECT contents FROM versions WHERE project=? AND id=?",
                             (selected["id"], f["id"])).fetchone()[0]
            return Response(raw, media_type="application/octet-stream", headers={
                "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                "Content-Disposition": "attachment; filename*=UTF-8''" + quote(f["name"], safe="")})
        if op != "list":
            if op != "create" and data.get("rev") != selected["rev"]:
                raise No(409, "项目有更新，请刷新后重试")
            update(db, selected, actor, me, people, data)
            selected["rev"] += 1
            if op == "create":
                visible.append(selected)
                db.execute("INSERT INTO projects VALUES(?,?,?)", (selected["id"], group, json.dumps(selected)))
            else:
                db.execute("UPDATE projects SET snapshot=? WHERE id=?", (json.dumps(selected), selected["id"]))
        return JSONResponse(dict(me=me, people=people, project=selected,
                                 projects=[dict(id=p["id"], title=p["title"]) for p in visible]),
                            headers={"Cache-Control": "no-store"})


async def research(r):
    actor = await identity(r)
    group = config.group()
    if r.query_params.get("group") != group:
        raise No(403, "课题组不匹配")
    async with httpx.AsyncClient(trust_env=False) as client:
        try:
            response = await client.get(config.url("auth") + "/auth/research", params={"group": group},
                                        headers={"authorization": r.headers["authorization"]})
        except httpx.HTTPError:
            raise No(503, "无法核验登录状态") from None
    if response.status_code != 200:
        raise No(403, "请重新登录课题组")
    roster = response.json()["members"]
    if not any(x["me"] and x["role"] == actor.role for x in roster):
        raise No(403, "角色已变更，请重新登录")
    data = await body(r, most=46 * 1024 * 1024, op=str)
    return await asyncio.to_thread(execute, r.app.state.folder / "files.db", group, actor, roster, data)
