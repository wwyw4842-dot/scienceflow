"""登录服务的验收：python3 -m services.auth.contract http://127.0.0.1:8801

真的登录要先设好密码：SF_TEST_PI=张老师的密码 SF_TEST_JIA=甲的密码。假的登录不用设。
加 --shared 只查假的登录也该有的那部分。
"""
import json
import os
import sys
import urllib.error
import urllib.request

from ..common.identity import CAN, check


def ask(base: str, method: str, path: str, b: dict | None = None, token: str = "") -> tuple[int, dict]:
    r = urllib.request.Request(base + path, None if b is None else json.dumps(b).encode(), {"content-type": "application/json", **({"authorization": f"Bearer {token}"} if token else {})}, method=method)
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def run(base: str, shared: bool = False) -> list[tuple[str, bool]]:
    out: list[tuple[str, bool]] = []
    say = lambda what, ok: out.append((what, bool(ok)))
    pw = {"pi": os.environ.get("SF_TEST_PI", "test-password"), "jia": os.environ.get("SF_TEST_JIA", "test-password")}
    say("开着", ask(base, "GET", "/health")[1].get("service") == "auth")
    code, pi = ask(base, "POST", "/auth/login", {"person": "pi", "password": pw["pi"]})
    say("张老师能登录", code == 200)
    code, jia = ask(base, "POST", "/auth/login", {"person": "jia", "password": pw["jia"]})
    say("甲能登录", code == 200)
    if not (pi.get("token") and jia.get("token")):
        return out
    keys = ask(base, "GET", "/auth/jwks")[1]
    say("公钥里没有私钥", keys.get("keys") and all("d" not in k for k in keys["keys"]))
    a, b = check(pi["token"], keys), check(jia["token"], keys)
    say("张老师的凭证别的服务认得，权限齐全", (a.id, a.role, set(a.can)) == ("pi", "mentor", set(CAN["mentor"])))
    say("甲没有张老师的权限", (b.id, b.role, b.can) == ("jia", "member", ()))
    say("“我是谁”对得上", ask(base, "GET", "/auth/me", token=jia["token"]) == (200, b.show()))
    say("没凭证、乱写的凭证都是 401", ask(base, "GET", "/auth/me")[0] == ask(base, "GET", "/auth/me", token="a.b.c")[0] == 401)
    say("没有这个人是 401，有中文原因", (x := ask(base, "POST", "/auth/login", {"person": "nobody", "password": "x"}))[0] == 401 and x[1].get("error"))
    code, again = ask(base, "POST", "/auth/refresh", {"refresh": jia["refresh"]})
    say("能续期，还是同一个人", code == 200 and check(again["token"], keys).id == "jia" and again["refresh"] != jia["refresh"])
    say("用过的续期口令不能再用", ask(base, "POST", "/auth/refresh", {"refresh": jia["refresh"]})[0] == 401)
    _, jia = ask(base, "POST", "/auth/login", {"person": "jia", "password": pw["jia"]})
    say("能退出", ask(base, "POST", "/auth/logout", {"refresh": jia["refresh"]})[0] == 204)
    say("退出以后不能续期", ask(base, "POST", "/auth/refresh", {"refresh": jia["refresh"]})[0] == 401)
    if shared:
        return out
    say("旧口令被再用过，同一次登录的新口令也作废", ask(base, "POST", "/auth/refresh", {"refresh": again["refresh"]})[0] == 401)
    say("密码错了是 401", ask(base, "POST", "/auth/login", {"person": "pi", "password": "definitely-wrong"})[0] == 401)
    say("甲不能重设别人的密码", ask(base, "POST", "/auth/people/yi/reset", {}, jia["token"])[0] == 403)
    code, new = ask(base, "POST", "/auth/people/yi/reset", {}, pi["token"])
    say("张老师能重设乙的密码", code == 200 and len(new.get("password", "")) >= 8)
    code, yi = ask(base, "POST", "/auth/login", {"person": "yi", "password": new.get("password", "")})
    say("乙用临时密码能登录，要求改密码", code == 200 and yi["must_change"] is True)
    say("乙能改密码", code == 200 and ask(base, "POST", "/auth/password", {"old": new["password"], "new": "new-password-123"}, yi["token"])[0] == 204)
    say("张老师能停用乙", ask(base, "POST", "/auth/people/yi/disabled", {"disabled": True}, pi["token"])[0] == 204)
    say("停用以后登不了", ask(base, "POST", "/auth/login", {"person": "yi", "password": "new-password-123"})[0] == 401)
    ask(base, "POST", "/auth/people/yi/disabled", {"disabled": False}, pi["token"])
    say("不能停用自己", ask(base, "POST", "/auth/people/pi/disabled", {"disabled": True}, pi["token"])[0] in (403, 409, 422))
    say("一直输错会先停一停", 429 in [ask(base, "POST", "/auth/login", {"person": "yi", "password": "wrong"})[0] for _ in range(7)])
    return out


if __name__ == "__main__":
    got = run(sys.argv[1].rstrip("/"), "--shared" in sys.argv)
    for what, ok in got:
        print("✓" if ok else "✗", what)
    sys.exit(0 if all(ok for _, ok in got) else 1)
