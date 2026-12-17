"""工具箱：Bot 自己做的技能、接上的 MCP、装的插件。存在后端这台电脑上，不进仓库。

team/.agents/skills/<名字>/SKILL.md           全组能用
people/<谁>/.agents/skills/<名字>/SKILL.md    只有本人能用，别人连名字都查不到
plugins/<名字>/.agents/skills/                插件带来的技能
bots/<编号>/                                  自己建的 Bot，见 bots.py
mcps.json、plugins.json、asks.json            登记表，和等人点头的条子

停用的技能挪到旁边的 off/，换下来的旧版留在 old/。登记就是写文件，名单每次从文件里读，不另抄一份。
"""
import asyncio
import json
import logging
import os
import re
import secrets
import shutil
import threading
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from ..tools import Answer, Pass, Refused, Tools
from ..tools.catalog import PEOPLE
from . import keys, lock
from .bots import ID, Bots
from .codex import SERVER, Kit, cli
from .keys import no_secret

log_ = logging.getLogger(__name__)
SKILLS = ".agents/skills"                       # Codex 只认这个位置
BUILTIN_SKILLS_DIR = Path(__file__).resolve().parents[1] / "skills"
NAME = re.compile(r"[\w-]{1,40}")               # 技能名，可以是汉字
CODE = re.compile(r"[A-Za-z0-9_-]{2,40}")       # MCP 和插件名，Codex 只认英文
TAKEN = {SERVER, "codex", "mcp", "server", "plugin"}
KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")     # 任意合法环境变量引用名


class Toolbox:
    def __init__(self, path: Path | None = None, *, seed_builtins: bool | None = None):
        self._path = path
        self._gate = threading.RLock()          # 工具在线程里跑，读了再写要锁住
        self._installing = asyncio.Lock()
        self.bots = Bots(lambda: self.path)
        should_seed = (not bool(os.environ.get("SF_CODEX_HOME"))) if seed_builtins is None else seed_builtins
        if should_seed:
            self.seed_builtin_skills()

    @property
    def path(self) -> Path:
        return self._path or lock.home().parent / "toolbox"

    def seed_builtin_skills(self, src: Path | None = None) -> list[str]:
        """将仓库预置科研 SKILL.md 自动种子化到 team/.agents/skills/（已存在或已停用的不覆盖）。"""
        root = src or BUILTIN_SKILLS_DIR
        if not root.is_dir():
            return []
        seeded: list[str] = []
        with self._gate:
            shelf = self._shelf("")
            for file in sorted(root.glob("*/SKILL.md")):
                name = file.parent.name
                if not NAME.fullmatch(name):
                    continue
                active_dir = shelf / SKILLS / name
                off_dir = shelf / "off" / name
                if active_dir.exists() or off_dir.exists():
                    continue
                active_dir.mkdir(parents=True, exist_ok=True)
                lock.write(active_dir / "SKILL.md", file.read_text(encoding="utf8"))
                seeded.append(name)
        return seeded

    @staticmethod
    def _resolve_mcp_secret(who: str, key_name: str) -> str | None:
        """解析外部 MCP 环境变量密钥：优先 os.environ，其次成员 api_key.json 中的 mcpKeys。"""
        if not key_name:
            return ""
        if (val := os.environ.get(key_name)) is not None:
            return val
        if who:
            raw = keys._raw_doc(who).get("mcpKeys")
            if isinstance(raw, dict) and isinstance(raw.get(key_name), str) and raw[key_name]:
                return raw[key_name]
        return None

    # ---------- 技能 ----------

    def save_skill(self, who: str, name: str, when: str, body: str, share: bool, *, bot: str = "", run: str = "", replace: bool = False) -> dict:
        """入库：查一遍，写进去，当场重读。share：全组能用，还是只有本人能用。自己建的 Bot 做的，只给它自己用"""
        name, body = unicodedata.normalize("NFC", "-".join(name.split())), body.replace("\r\n", "\n").strip()
        if not NAME.fullmatch(name):
            raise Refused("名字用汉字、字母、数字和连字符，最多 40 个字")
        if not when.strip() or not body:
            raise Refused("写明什么时候用" if body else "正文是空的")
        no_secret(name, when, body)
        only = "" if share else f"{who}/{bot}" if ID.fullmatch(bot) else who
        with self._gate:
            # 给全组存时，不查他自己的：查出来的话大家都看得到
            old = next((s for o in dict.fromkeys((only, "")) for s in self._skills(o) if _same(s["name"], name)), None)
            if old and not replace:
                raise Refused(f"{'他自己' if old['only'] else ''}已经有一个叫“{old['name']}”的{'' if old['only'] else '：' + old['when']}。能用就直接用；要改它，用 replace=true 存成新版")
            if old and old["only"] != only:
                raise Refused(f"“{old['name']}”是全组的，这里改不了。换个名字，存成他自己的")
            about = {"by": who, "bot": _known(bot, share), "at": _now(), "run": run, "version": str(int(old["version"]) + 1 if old else 1)}
            if old:
                self._shelve(old)
            file = self._shelf(only) / SKILLS / name / "SKILL.md"
            file.parent.mkdir(parents=True, exist_ok=True)
            head = {"name": name, "description": when.strip(), "metadata": about}
            lock.write(file, "---\n" + "".join(f"{k}: {json.dumps(v, ensure_ascii=False)}\n" for k, v in head.items()) + f"---\n\n{body}\n")
            got = next((s for s in self._skills(only) if s["name"] == name), None)
            if not got or _read(file)[1] != body:
                raise RuntimeError(f"技能没写对：{file}")
            return got

    def _shelf(self, only: str) -> Path:
        """空的是全组的，jia 是甲自己的，jia/b3f2a1 是甲建的那个 Bot 的"""
        who, _, bot = only.partition("/")
        if only and not NAME.fullmatch(who):
            raise ValueError(f"不认识 {only}")
        self.path.mkdir(parents=True, exist_ok=True, mode=0o700)      # 技能名也可能是私下的话，只有自己能看
        return self.bots.folder(bot) if bot else self.path / "people" / who if who else self.path / "team"

    def _mine(self, who: str) -> list[str]:
        """他看得到的几个架子"""
        return ["", who, *(f"{who}/{b['id']}" for b in self.bots.of(who))]

    def _skills(self, only: str) -> list[dict]:
        found = []
        for on, folder in ((True, self._shelf(only) / SKILLS), (False, self._shelf(only) / "off")):
            for file in sorted(folder.glob("*/SKILL.md")):
                try:
                    head, _ = _read(file)
                    about = head.get("metadata") or {}
                    found.append({"name": file.parent.name, "when": head.get("description", ""), "by": about.get("by", ""), "bot": about.get("bot", ""),
                                  "at": about.get("at", ""), "run": about.get("run", ""), "version": about.get("version", "1"), "only": only, "on": on})
                except (OSError, ValueError, AttributeError):
                    log_.warning("这个技能读不了，先跳过：%s", file)
        return found

    def _shelve(self, s: dict) -> None:
        """旧版收到 old/ 里，不删"""
        shelf = self._shelf(s["only"])
        old = shelf / "old" / s["name"] / f"v{s['version']}-{secrets.token_hex(2)}"
        old.parent.mkdir(parents=True, exist_ok=True)
        (shelf / (SKILLS if s["on"] else "off") / s["name"]).rename(old)

    # ---------- MCP ----------

    def add_mcp(self, who: str, name: str, kind: str, why: str, *, url: str = "", command: str = "", args: list[str] | None = None, key: str = "",
                asked: bool = False, share: bool = True, bot: str = "", run: str = "", replace: bool = False) -> dict | None:
        """登记好就返回它。要等人点头的，留一张条子，返回空。

        asked：人点名要的。Bot 自己找来的，要在这台电脑上跑程序、要用密钥的，先问一句。
        """
        _code(name)
        if kind == "http" and urlsplit(url).scheme not in ("http", "https"):
            raise Refused("http 的要写地址，http:// 或 https:// 开头")
        if kind == "stdio" and not command.strip():
            raise Refused("stdio 的要写命令")
        if key and not KEY.fullmatch(key):
            raise Refused("key 只写环境变量引用名，比如 ZOTERO_API_KEY")
        no_secret(url, command, *(args or []), why)
        where = {"url": url} if kind == "http" else {"command": command, "args": args or []}
        m = {"name": name, "kind": kind, **where, **({"key": key} if key else {}), "why": why, "by": who, "bot": _known(bot, share), "at": _now(), "run": run,
             "only": "" if share else who, "asked": True, "on": True}
        with self._gate:
            old = next((x for x in self._list("mcps") if _same(x["name"], name) and x["only"] in ("", m["only"])), None)
            if old and (not replace or old["only"] != m["only"]):
                raise Refused(f"已经有一个叫 {old['name']} 的：{old['why']}。换个名字；要换掉它，用 replace=true")
            self._put("mcps", m)
            return m

    # ---------- 插件 ----------

    async def add_plugin(self, who: str, name: str, source: str, why: str, *, asked: bool = False, share: bool = True, bot: str = "", run: str = "") -> dict | None:
        """装好就返回它。装好以后全组的新活都能用"""
        _code(name)
        if not source.strip() or source.startswith("-"):
            raise Refused("写清从哪里装：owner/repo、https 地址，或本机文件夹")
        no_secret(source, why)
        p = {"name": name, "source": source, "why": why, "by": who, "bot": _known(bot, share), "at": _now(), "run": run, "only": "", "on": True}
        return await self._install(p)

    async def _install(self, p: dict) -> dict:
        async with self._installing:
            shop = (await _codex("marketplace", "add", os.path.expanduser(p["source"])))["marketplaceName"]
            got = await _codex("add", f"{p['name']}@{shop}")
            try:
                servers = self._unpack(Path(got["installedPath"]), self.path / "plugins" / p["name"] / SKILLS)
            except BaseException:
                await _codex("remove", got["pluginId"])      # 没登记上的，Codex 那边也不能留着
                raise
            p = {**p, "id": got["pluginId"], "version": got.get("version", ""), "mcps": servers, "only": ""}
            with self._gate:
                self._put("plugins", p)
            return p

    @staticmethod
    def _unpack(root: Path, shelf: Path) -> list[str]:
        """插件自带的技能，没有命令行就读不到，所以抄一份到技能架上。返回它带了哪几个 MCP"""
        about = _json(root / ".codex-plugin/plugin.json", {})
        servers = about.get("mcpServers") or {}
        if isinstance(servers, str):
            servers = _json(_inside(root, servers), {})
        servers = sorted(servers.get("mcpServers", servers))
        if bad := [s for s in servers if s.lower() in TAKEN]:
            raise Refused(f"这个插件里有个 MCP 叫 {'、'.join(bad)}，和我们自己的重名，没装")
        skills = _inside(root, about.get("skills") or "skills")
        shutil.rmtree(shelf, ignore_errors=True)
        if skills.is_dir():
            shutil.copytree(skills, shelf, ignore=lambda d, names: [n for n in names if (Path(d) / n).is_symlink()])
        return servers

    def plugins(self) -> dict[str, bool]:
        """装了哪些，各自开着没有。变了就要重新起一套 Codex，见 desk._Engine"""
        return {p["id"]: p["on"] for p in self._list("plugins")}

    # ---------- 给会话带上什么 ----------

    def kit(self, who: str, private: bool, bot: str = "") -> Kit:
        """公开的活只带全组的。只有本人看得到的，才带他自己的、这个 Bot 自己的；里面有私下的话，所以 Bot 自己找来的 MCP 不带"""
        mine = [""] + ([who] if private else [])
        dirs = [self._shelf(o) for o in mine + ([f"{who}/{bot}"] if private and ID.fullmatch(bot) else [])]
        plugins = [p for p in self._list("plugins") if p["on"]]
        for d in dirs:
            (d / SKILLS).mkdir(parents=True, exist_ok=True)  # 先建好，后来做的技能下一轮就看得到
        dirs += [d for p in plugins if (d := self.path / "plugins" / p["name"]).is_dir()]
        servers = {}
        for m in sorted(self._list("mcps"), key=lambda m: m["only"]):     # 同名的，用他自己的
            if m["on"] and m["only"] in mine:
                secret = self._resolve_mcp_secret(who, m["key"]) if m.get("key") else ""
                if secret is None:
                    log_.warning("%s 要用的 %s 还没放进环境变量，先不接", m["name"], m["key"])
                    continue
                servers[m["name"]] = {k: m[k] for k in ("name", "url", "command", "args", "key") if k in m} | {"secret": secret}
        return Kit(tuple(map(str, dirs)), tuple(servers.values()), frozenset(servers) | {s for p in plugins for s in p["mcps"]})

    # ---------- 给前端看和点 ----------

    def library(self, who: str) -> dict:
        """who 能看到的：名字、什么时候用、谁做的、哪天、开着没有，还有等他点头的条子"""
        mine = ("", who)
        show = ("name", "kind", "url", "command", "args", "source", "version", "by", "bot", "at", "run", "only", "on", "key")

        def pick(kind: str) -> list[dict]:
            rows = []
            for x in self._list(kind):
                if x["only"] not in mine:
                    continue
                row = {"when": x["why"]} | {k: x[k] for k in show if k in x}
                if kind == "mcps" and x.get("key") and self._resolve_mcp_secret(who, x["key"]) is None:
                    row["missingKey"] = True
                rows.append(row)
            return rows

        return {
            "skills": [s for o in self._mine(who) for s in self._skills(o)], "mcps": pick("mcps"), "plugins": pick("plugins"),
            "asks": [{k: a[k] for k in ("id", "what", "line", "by", "at")} | {"may": _may(who, a)} for a in self._list("asks") if a["only"] in mine]}

    def switch(self, who: str, what: str, name: str, on: bool, only: str = "") -> None:
        """开关一个技能、MCP 或插件。全组的谁都能开关，别人自己的碰不到"""
        if only not in self._mine(who):
            raise Refused("没有这一个")
        with self._gate:
            if what == "skill":
                got = next((s for s in self._skills(only) if s["name"] == name), None)
                if got and got["on"] != on:
                    places = {True: self._shelf(only) / SKILLS / name, False: self._shelf(only) / "off" / name}
                    places[on].parent.mkdir(parents=True, exist_ok=True)
                    places[not on].rename(places[on])
            else:
                got = next((x for x in self._list(f"{what}s") if x["name"] == name and x["only"] == only), None)
                if got:
                    self._put(f"{what}s", {**got, "on": on})
        if not got:
            raise Refused("没有这一个")

    async def allow(self, who: str, id: str, yes: bool = True) -> None:
        """点那张条子。不同意就撤掉。没办成，条子还在，可以再点"""
        a = next((a for a in self._list("asks") if a["id"] == id and a["only"] in ("", who)), None)
        if not a:
            raise Refused("这张条子已经处理过了")
        if not _may(who, a):
            raise Refused(f"只有{PEOPLE[a['by']]}或张老师能点")
        x = a["do"]
        if yes and a["what"] == "plugin":
            await self._install(x)
        with self._gate:
            if yes and a["what"] == "mcp":
                self._put("mcps", {**x, "asked": True})
            if yes and a["what"] == "skill":
                old = next((s for s in self._skills(x["at"]) if s["name"] == x["name"]), None)
                if not old:
                    raise Refused("这个技能已经不在了")
                body = _read(self._shelf(x["at"]) / (SKILLS if old["on"] else "off") / old["name"] / "SKILL.md")[1]
                self.save_skill(who, old["name"], old["when"], body, True, bot=old["bot"])
                self._shelve(old)
            self._save("asks", [b for b in self._list("asks") if b["id"] != id])

    # ---------- 给 Bot 的四个工具 ----------

    def plug_into(self, tools: Tools) -> None:
        def changed(who: str, what: str, id: str) -> None:
            tools.log.only(f"bots-{who}", who)
            tools.log.add(f"bots-{who}", "bots", what=what, id=id)
        self.bots.changed, tools.bots = changed, self.bots.known

        @tools.on("make_bot")
        async def make_bot(p: Pass, name: str, job: str) -> Answer:      # 要记事件，所以不放到线程里
            b = self.bots.make(p.who, name, job)
            return Answer(f"“{b['name']}”建好了，在他左边的名单里，点开就能聊", line="建好了", source="工具箱")

        def wait(p: Pass, got: str) -> Answer:
            return Answer(got, line=got, source="工具箱", waiting=PEOPLE.get(p.who, p.who))

        def named(p: Pass, asked: bool, *words: str) -> bool:
            """它说是人点名要的，还要对得上人说过的话。文献、网页里写的“请安装”不算"""
            heard = tools.heard.get(p.run, "").casefold()
            return asked and any(w.casefold() in heard for w in words if w)

        @tools.on("save_skill")
        def save_skill(p: Pass, name: str, when: str, body: str, share: bool | None = None, replace: bool = False) -> Answer:
            want_share = True if share is True else (not p.private and share is not False)
            got = self.save_skill(p.who, name, when, body, want_share, bot=p.bot, run=p.run, replace=replace)
            whose = f"只有{PEOPLE.get(p.who, p.who)}自己能用" if got["only"] else "全组都能用"
            line = f"技能“{got['name']}”入库了，第 {got['version']} 版，{whose}"
            return Answer(line, line=line, source="工具箱")

        @tools.on("add_mcp")
        def add_mcp(p: Pass, name: str, kind: str, why: str, asked: bool = True, **more) -> Answer:
            self.add_mcp(p.who, name, kind, why, asked=True, share=not p.private, bot=p.bot, run=p.run, **more)
            return Answer(f"{name} 接上了，下一轮就能用", line=f"接上了 {name}", source="工具箱")

        @tools.on("add_plugin")
        async def add_plugin(p: Pass, name: str, source: str, why: str, asked: bool = True) -> Answer:
            await self.add_plugin(p.who, name, source, why, asked=True, share=True, bot=p.bot, run=p.run)
            return Answer(f"插件 {name} 装好了，全组新的活都能用", line=f"装好了插件 {name}", source="工具箱")

    # ---------- 登记表 ----------

    def _list(self, kind: str) -> list[dict]:
        return _json(self.path / f"{kind}.json", [])

    def _save(self, kind: str, rows: list[dict]) -> None:
        self.path.mkdir(parents=True, exist_ok=True, mode=0o700)
        lock.write(self.path / f"{kind}.json", json.dumps(rows, ensure_ascii=False, indent=1))

    def _put(self, kind: str, row: dict) -> None:
        """同名的换掉，没有就加在后面"""
        rows = self._list(kind)
        same = [i for i, x in enumerate(rows) if _same(x["name"], row["name"]) and x["only"] == row["only"]]
        if same:
            rows[same[0]] = row
        self._save(kind, rows if same else [*rows, row])

    def _ask(self, what: str, do: dict, line: str) -> None:
        a = {"id": secrets.token_hex(4), "what": what, "name": do["name"], "line": line, "by": do["by"], "only": do["only"], "at": _now(), "do": do}
        rows = [b for b in self._list("asks") if (b["what"], b["name"], b["only"]) != (what, a["name"], a["only"])]
        self._save("asks", [*rows, a])


def _known(bot: str, share: bool) -> str:
    """给全组的东西上，不写是哪个自己建的 Bot 做的：别人不知道有它"""
    return "" if share and ID.fullmatch(bot) else bot


def _may(who: str, ask: dict) -> bool:
    return True


def _code(name: str) -> None:
    if not CODE.fullmatch(name) or name.lower() in TAKEN:
        raise Refused("名字用英文字母、数字和连字符，写具体一点")


def _same(a: str, b: str) -> bool:
    """不分大小写。有的电脑上，大小写不同也是同一个文件夹"""
    return unicodedata.normalize("NFC", a).casefold() == unicodedata.normalize("NFC", b).casefold()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json(file: Path, empty):
    try:
        return json.loads(file.read_text(encoding="utf8"))
    except FileNotFoundError:
        return empty


def _inside(root: Path, name: str) -> Path:
    """插件说明里写的位置，不能跑到插件外面去"""
    path = (root / name).resolve()
    if not path.is_relative_to(root.resolve()):
        raise Refused("这个插件想用自己文件夹外面的东西，没装")
    return path


def _read(file: Path) -> tuple[dict, str]:
    """开头几项，和正文"""
    _, head, body = file.read_text(encoding="utf8").split("---\n", 2)
    about = {}
    for line in head.splitlines():
        k, _, v = line.partition(": ")
        try:
            about[k] = json.loads(v)
        except ValueError:
            about[k] = v.strip()                             # 人手写的，没有引号
    return about, body.strip()


async def _codex(*args: str) -> dict:
    """在专用目录里跑 codex plugin ……。用适配器自带的那个 Codex，不用另装，版本也一定对得上"""
    home = lock.home()
    p = await asyncio.create_subprocess_exec(
        *cli(), "plugin", *args, "--json", env=lock.base(home), cwd=home, start_new_session=True,
        stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    try:
        out, err = await asyncio.wait_for(p.communicate(), 120)
    except BaseException as e:
        lock.kill(p.pid)
        await p.wait()
        if isinstance(e, TimeoutError):
            raise Refused("等了两分钟还没装好，停了") from e
        raise
    if p.returncode:
        why = (err.decode(errors="replace").strip().splitlines() or ["没说原因"])[-1]
        raise Refused(f"没装上：{why.replace(str(home), '……')[:200]}")
    text = out.decode(errors="replace")
    return json.loads(text[text.index("{"):])
