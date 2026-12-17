"""补充 contract 未覆盖的会话隔离、并发和限流边界。"""
import asyncio
import os
import runpy
import secrets
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import patch

import httpx


class AuthTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        output = StringIO()
        env = patch.dict(os.environ, SF_SERVER_DATA=folder.name, SF_GROUP_ID="alpha")
        env.start()
        self.addCleanup(env.stop)
        with redirect_stdout(output):
            self.service = runpy.run_module("services.auth.main")
        self.password = next(line.split()[-1] for line in output.getvalue().splitlines() if line.startswith("jia "))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.service["app"]), base_url="http://local")
        self.addAsyncCleanup(self.client.aclose)

    async def login(self):
        response = await self.client.post("/auth/login", json={"person": "jia", "password": self.password})
        self.assertEqual(response.status_code, 200)
        return response.json()

    async def renew(self, session):
        return await self.client.post("/auth/refresh", json={"refresh": session["refresh"]})

    async def test_profile(self):
        from services.auth.invite import create

        path = "/auth/profile?group=alpha"
        name = "林·安娜 O’Neil-Sun"
        self.assertEqual((await self.client.put(path, json={"name": name})).status_code, 401)
        data = dict(group="alpha", person="000123", password=secrets.token_urlsafe(), invite=create())
        self.assertEqual((await self.client.post("/auth/register", json=data | {"name": "  "})).status_code, 422)
        session = (await self.client.post("/auth/register", json=data | {"name": f" {name} "})).json()
        self.assertEqual(session["person"], dict(id="000123", name=name, role="member", can=[]))
        headers = {"Authorization": "Bearer " + session["token"]}
        for bad in ["", "  ", "李" * 41, "000123", "甲\n乙", "李\u202e明", "<b>甲</b>", None]:
            self.assertEqual((await self.client.put(path, headers=headers, json={"name": bad})).status_code, 422)
        change = dict(name="张老师", id="pi", person="pi", role="mentor", can=["people.manage"])
        self.assertEqual((await self.client.put("/auth/profile?group=beta", headers=headers, json=change)).status_code, 403)
        self.assertEqual((await self.client.get(path, headers=headers)).json()["name"], name)
        self.assertEqual((await self.client.put(path, headers=headers, json=change)).status_code, 200)
        me = (await self.client.get("/auth/me", headers=headers)).json()
        self.assertEqual(me, dict(id="000123", name="张老师", role="member", can=[]))
        self.assertEqual((await self.client.post("/auth/people/yi/reset", headers=headers)).status_code, 403)
        roster = (await self.client.get("/auth/members?group=alpha", headers=headers)).json()["members"]
        self.assertEqual(sum(r["name"] == "张老师" for r in roster), 2)
        self.assertEqual([r["role"] for r in roster if r["me"]], ["member"])
        self.assertNotIn("000123", str(roster))
        fresh = (await self.renew(session)).json()
        self.assertEqual(fresh["person"], me)
        await self.client.post("/auth/logout", json={"refresh": fresh["refresh"]})
        self.assertEqual((await self.client.put(path, headers=headers, json=change)).status_code, 401)

    async def test_members(self):
        from services.auth.invite import create

        path = "/auth/members?group=alpha"
        self.assertEqual((await self.client.get(path)).status_code, 401)
        headers = {"Authorization": "Bearer " + (await self.login())["token"]}
        self.assertEqual((await self.client.get("/auth/members?group=beta", headers=headers)).status_code, 403)
        for size, uid in enumerate(("00123456", "99123456"), 4):
            result = await self.client.post("/auth/register", json=dict(
                group="alpha", person=uid, password=secrets.token_urlsafe(), invite=create()))
            own = {"Authorization": "Bearer " + result.json()["token"]}
            response = await self.client.get(path, headers=own)
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertNotIn(uid, response.text)
            rows = response.json()["members"]
            self.assertEqual(len(rows), size)
            self.assertEqual([m for m in rows if m["me"]], [rows[-1]])
            self.assertEqual(set(rows[-1]), {"name", "role", "me"})
            self.assertEqual(rows[-1]["role"], "member")
        self.assertNotEqual(rows[-2]["name"], rows[-1]["name"])
        with self.service["transaction"]() as db:
            db.execute("UPDATE people SET disabled=1 WHERE id=?", (uid,))
            db.execute("UPDATE people SET name='新名字' WHERE id='pi'")
        self.assertEqual((await self.client.get(path, headers=own)).status_code, 401)
        disabled = await self.client.put("/auth/profile?group=alpha", headers=own, json={"name": "测试姓名"})
        self.assertEqual(disabled.status_code, 401)
        active = (await self.client.get(path, headers=headers)).json()["members"]
        self.assertEqual(len(active), 4)
        self.assertEqual(active[-1]["name"], rows[-2]["name"])
        self.assertEqual(active[0], dict(name="新名字", role="mentor", owner="pi", me=False))

    async def test_password(self):
        other = await self.login()
        current = (await self.renew(await self.login())).json()
        headers = {"Authorization": "Bearer " + current["token"]}
        for new, status in [("short", 422), ("abcdefgh", 204)]:
            result = await self.client.post("/auth/password", headers=headers, json={"old": self.password, "new": new})
            self.assertEqual(result.status_code, status)
        self.assertEqual((await self.renew(other)).status_code, 401)
        self.assertFalse((await self.renew(current)).json()["must_change"])
        self.password = "abcdefgh"
        self.assertFalse((await self.login())["must_change"])

    async def test_replay(self):
        session = await self.login()
        results = await asyncio.gather(self.renew(session), self.renew(session))
        self.assertEqual(sorted(r.status_code for r in results), [200, 401])
        issued = next(r.json() for r in results if r.status_code == 200)
        self.assertEqual((await self.renew(issued)).status_code, 401)

    async def test_limits(self):
        async def attempt(name, ip):
            r = await self.client.post("/auth/login", headers={"x-forwarded-for": ip},
                                       json={"person": name, "password": "wrong"})
            return r.status_code

        for n in range(5):
            self.assertEqual(await attempt("jia", f"192.0.2.{n}"), 401)
            self.assertEqual(await attempt(str(n), "192.0.2.99"), 401)
        self.assertEqual(await attempt("jia", "192.0.2.10"), 429)
        self.assertEqual(await attempt("pi", "192.0.2.99"), 429)
        self.assertEqual(await attempt("pi", "192.0.2.10"), 401)
        with self.service["transaction"]() as db:
            db.execute("UPDATE tries SET at=?", (self.service["stamp"](minutes=-11),))
        await self.login()

    async def test_registration(self):
        from services.auth.invite import create

        code = create()
        data = dict(group="alpha", person="00123", password=secrets.token_urlsafe(), invite=code)
        for change, status in [({"person": "pi"}, 422), ({"group": "beta"}, 403),
                               ({"invite": "wrong"}, 422), ({"password": "short"}, 422)]:
            result = await self.client.post("/auth/register", json=data | change)
            self.assertEqual(result.status_code, status)
        result = await self.client.post("/auth/register", json=data | dict(role="mentor", can=["people.manage"]))
        self.assertEqual(result.status_code, 200)
        account = result.json()
        self.assertEqual(account["person"], dict(id="00123", name="00123", role="member", can=[]))
        self.assertFalse(account["must_change"])
        headers = {"Authorization": "Bearer " + account["token"]}
        self.assertEqual((await self.client.post("/auth/people/pi/reset", headers=headers)).status_code, 403)
        self.assertEqual((await self.client.post("/auth/register", json=data | dict(person="2"))).status_code, 422)
        second = data | dict(invite=create())
        self.assertEqual((await self.client.post("/auth/register", json=second)).status_code, 409)
        self.assertEqual((await self.client.post("/auth/register", json=second | dict(person="2"))).status_code, 200)
        data.pop("invite")
        self.assertEqual((await self.client.post("/auth/login", json=data | dict(group="beta"))).status_code, 403)
        with redirect_stdout(StringIO()) as output:
            restarted = runpy.run_module("services.auth.main")
        self.assertEqual(output.getvalue(), "")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=restarted["app"]), base_url="http://local") as client:
            self.assertEqual((await client.post("/auth/login", json=data)).status_code, 200)
        with patch.dict(os.environ, SF_GROUP_ID="beta"), self.assertRaises(RuntimeError):
            runpy.run_module("services.auth.main")

    async def test_invite_race_and_expiry(self):
        from services.auth.invite import create

        data = dict(group="alpha", password=secrets.token_urlsafe(), invite=create())
        with self.service["transaction"]() as db:
            db.execute("UPDATE invites SET expires_at=?", (self.service["stamp"](seconds=-1),))
        self.assertEqual((await self.client.post("/auth/register", json=data | dict(person="1"))).status_code, 422)
        data["invite"] = create()
        results = await asyncio.gather(*(self.client.post("/auth/register", json=data | dict(person=id)) for id in ("1", "2")))
        self.assertEqual(sorted(r.status_code for r in results), [200, 422])
