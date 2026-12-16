"""Bot 跑 Python 的地方：就在人选的文件夹里，能选几个，第一个是主的。没选就给这个对话开一个空的。

选了的文件夹随便读写，能上网，能装包。别的都看不到，包括登录文件、密钥、别人的对话，也连不上本机的服务。
用 Codex 自带的沙箱隔开，见 codex/source。跑完新出来的、改过的文件，自动存一份到全组的资料。
"""
import asyncio
import contextlib
import hashlib
import json
import os
import re
import shutil
import signal
import sys
from collections import defaultdict
from itertools import count, islice
from pathlib import Path

from ..tools import Answer, Pass, Refused, Tools
from ..tools.catalog import PEOPLE
from . import lock
from .bots import ID as OWN
from .codex import cli
from .chats import place
from .files import MOST, Files, clean

LIMIT = 600            # 一段代码最多跑几秒
SHOW, TELL = 4000, 8000      # 输出给人看多长、给 Bot 看多长
MANY = 30              # 一次最多收几个新文件
FAR = 50000            # 选的文件夹特别大时，最多看这么多个文件
FONTS = "PingFang SC, Hiragino Sans GB, Heiti TC, Microsoft YaHei, SimHei, Noto Sans CJK SC, WenQuanYi Zen Hei, DejaVu Sans"


def readable() -> list[str]:
    """除了自己的文件夹，还要能读到的：Python 本身、装好的包、字体"""
    base = Path(sys.base_prefix).resolve()
    brew = next((p for p in base.parents if (p / "Cellar").is_dir()), None)          # Homebrew 的 Python 还要用旁边的库
    found = [Path(sys.prefix), Path(sys.prefix).resolve(), base, brew, "/System/Library/Fonts", "/Library/Fonts", "/usr/share/fonts", "/etc/fonts", "/var/cache/fontconfig"]
    return list(dict.fromkeys(str(p) for p in found if p and Path(p).exists()))


def config(more: list[Path]) -> str:
    """more：除了主的那个，还能读写哪几个"""
    can = "\n".join([*(f'{json.dumps(p)} = "read"' for p in readable()), *(f'{json.dumps(str(p))} = "write"' for p in more)])
    return f"""default_permissions = "lab"
[features]
network_proxy = true
[permissions.lab.filesystem]
":minimal" = "read"
{can}
[permissions.lab.filesystem.":workspace_roots"]
"." = "write"
[permissions.lab.network]
enabled = true
[permissions.lab.network.domains]
"*" = "allow"
"""


class Lab:
    def __init__(self, tools: Tools, files: Files, path: Path | None = None):
        self.tools, self.files, self._path = tools, files, path
        self._ids, self._busy = count(1), defaultdict(asyncio.Lock)     # 同一个文件夹一次只跑一段，不然分不清文件是谁跑出来的

    @property
    def path(self) -> Path:
        return self._path or lock.home().parent / "lab"

    # ---------- 选文件夹 ----------

    def _picked(self) -> dict:
        try:
            return json.loads((self.path / "folders.json").read_text(encoding="utf8"))
        except (OSError, ValueError):
            return {}

    def folders(self, who: str, where: str) -> list[Path]:
        """这个对话选了哪几个。没单独选过的，用他上次选的。已经不在了的不算"""
        got = self._picked()
        return [Path(x) for x in got.get(f"{who}/{where}", got.get(who, [])) if Path(x).is_dir()]

    def pick(self, who: str, where: str, paths: list[str]) -> list[Path]:
        data, found = lock.home().parent.resolve(), []
        for x in paths:
            at = Path(x).expanduser()
            if not at.is_absolute() or not at.is_dir():
                raise Refused("没有这个文件夹")
            at = at.resolve()
            if data.is_relative_to(at) or at.is_relative_to(data):      # 里面有登录文件和别人的对话
                raise Refused("范围太大了，选里面具体的一个文件夹")
            if at not in found:
                found.append(at)
        self.path.mkdir(parents=True, exist_ok=True, mode=0o700)
        rows = [str(x) for x in found]
        lock.write(self.path / "folders.json", json.dumps({**self._picked(), who: rows, f"{who}/{where}": rows}, ensure_ascii=False))
        return found

    def _place(self, p: Pass) -> tuple[str, list[Path]]:
        """在哪里跑。交给别的 Bot 的、派出去的子 Agent，都跟着原来那个对话"""
        root = p.run.split("/")[0]
        start = next((e for e in reversed(self.tools.log.events) if e.run == root and e.kind == "start"), None)
        where = place(start.data.get("bot", p.bot), start.thread) if start else p.run
        key = re.sub(r"[^\w-]", "_", f"{p.who}-{where}")
        if not (found := self.folders(p.who, where)):
            found = [self.path / "work" / key]
            found[0].mkdir(parents=True, exist_ok=True, mode=0o700)
        return key, found

    def _bring(self, at: Path, names: list[str]) -> None:
        """要用的全组资料放进来。这里已经有同名的，就用这里的，不盖掉"""
        have = self.files.latest()
        for name in names:
            if (at / clean(name)).exists():
                continue
            if not (src := self.files.at(have[name]["id"]) if name in have else None):
                raise Refused(f"没有 {name} 这个文件，先看看有哪些资料")
            shutil.copy2(src, at / name)

    @staticmethod
    def _look(folders: list[Path]) -> dict[Path, tuple]:
        """现在有哪些文件。点开头的、装的依赖不算"""
        def walk():
            for root in folders:
                for at, dirs, names in os.walk(root):
                    dirs[:] = [d for d in dirs if not d.startswith(".") and d not in ("node_modules", "__pycache__", "venv") and not (Path(at) / d).is_symlink()]
                    yield from (Path(at) / n for n in names if not n.startswith("."))
        found = {}
        for f in islice(walk(), FAR):
            with contextlib.suppress(OSError):
                if not f.is_symlink() and f.is_file():
                    found[f] = (f.stat().st_mtime_ns, f.stat().st_size)
        return found

    # ---------- 跑 ----------

    async def run(self, p: Pass, title: str, code: str, skill: str = "", need: list[str] | None = None) -> Answer:
        id, log, (key, folders) = next(self._ids), self.tools.log, self._place(p)
        async with self._busy[folders[0]]:
            await asyncio.to_thread(self._bring, folders[0], need or [])
            log.add(p.run, "run", p.sub, id=id, title=title, skill=skill, code=code)
            out, ok, kept, left = "没跑完，停了", False, [], []
            try:
                before = await asyncio.to_thread(self._look, folders)
                out, ok = await self._go(key, folders, code)
                after = await asyncio.to_thread(self._look, folders)
                for f in sorted((f for f, x in after.items() if before.get(f) != x), key=lambda f: after[f][0]):
                    if after[f][1] > MOST or len(kept) >= MANY:
                        left.append(f.name)
                    else:
                        tmp = self.files.new()
                        await asyncio.to_thread(shutil.copyfile, f, tmp)
                        kept.append(self.files.keep(tmp, f.name, p.who, "" if OWN.fullmatch(p.bot) else p.bot))      # 自己建的 Bot，别人不知道有它
            finally:
                log.add(p.run, "ran", p.sub, id=id, ok=ok, out=_cut(out, SHOW), files=[{"id": x["id"], "name": x["name"], "src": f"/api/file/{x['id']}"} for x in kept])
        says = {"跑成了": ok, "输出": _cut(out, TELL), "存下的文件": [x["name"] for x in kept]}
        return Answer({**says, **({"太大或太多，没存": left} if left else {})})

    async def _go(self, key: str, folders: list[Path], code: str) -> tuple[str, bool]:
        # 它自己要用的东西放在旁边，不弄乱人的文件夹。沙箱的配置再单独放，跑的代码改不到
        home, side = self.path / "codex" / key, self.path / "side" / key
        for d in (home, *(side / x for x in ("tmp", "mpl", "pkgs", "steps"))):
            d.mkdir(parents=True, exist_ok=True, mode=0o700)
        side = side.resolve()
        lock.write(home / "config.toml", config([*folders[1:], side]))
        script = side / "steps" / f"{hashlib.sha256(code.encode()).hexdigest()[:12]}.py"
        script.write_text(code, encoding="utf8")
        (side / "mpl/matplotlibrc").write_text(f"backend: Agg\nfont.family: sans-serif\nfont.sans-serif: {FONTS}\naxes.unicode_minus: False\nsavefig.dpi: 200\nsavefig.bbox: tight\n", encoding="utf8")
        env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "HTTPS_PROXY", "NO_PROXY") if os.environ.get(k)} | {
            "CODEX_HOME": str(home), "HOME": str(side), "TMPDIR": str(side / "tmp"), "MPLCONFIGDIR": str(side / "mpl"), "PYTHONPATH": str(side / "pkgs"), "PIP_TARGET": str(side / "pkgs"),
            "PIP_DISABLE_PIP_VERSION_CHECK": "1", "PIP_NO_CACHE_DIR": "1", "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1", "LANG": "en_US.UTF-8"}
        p = await asyncio.create_subprocess_exec(*cli(), "sandbox", "-P", "lab", "-C", str(folders[0]), "--", sys.executable, str(script), cwd=folders[0], env=env,
                                                 stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True)
        got = bytearray()

        async def pour() -> None:
            while chunk := await p.stdout.read(65536):
                got.extend(chunk)
                del got[:-1_000_000]                       # 一直往外打的，只留最后一段
        try:
            async with asyncio.timeout(LIMIT):
                await pour()
                await p.wait()
        except TimeoutError:
            return f"{_text(got, [*folders, side])}\n超过 {LIMIT // 60} 分钟没跑完，停了", False
        finally:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(p.pid, signal.SIGKILL)           # 它起的别的程序一起收掉
            await p.wait()
        return _text(got, [*folders, side]), p.returncode == 0

    def plug_into(self, tools: Tools) -> None:
        @tools.on("run_code")
        async def run_code(p: Pass, title: str, code: str, skill: str = "", need: list[str] | None = None) -> Answer:
            if not code.strip():
                raise Refused("还没写代码")
            return await self.run(p, title, code, skill, need)

        @tools.on("list_files")
        def list_files(p: Pass) -> Answer:
            folders = self._place(p)[1]
            here = [str(f.relative_to(folders[0])) if f.is_relative_to(folders[0]) else str(f) for f in islice(self._look(folders), 300)]
            team = [{"name": x["name"], "谁的": PEOPLE.get(x["who"], x["who"]), "第几版": x["v"], "KB": round(x["size"] / 1024, 1), "哪天": x["at"][:10]} for x in self.files.latest().values()]
            return Answer({"当前文件夹里": here, "全组的资料": team}, line=f"文件夹里 {len(here)} 个，全组的 {len(team)} 个", source="资料")


def _text(got: bytes, folders: list[Path]) -> str:
    """本机路径不给人看"""
    text = got.decode(errors="replace")
    for x in folders:
        text = text.replace(f"{x.resolve()}/", "").replace(f"{x}/", "")
    return re.sub(r"steps/[0-9a-f]{12}\.py", "这段代码", text).strip()


def _cut(text: str, most: int) -> str:
    """太长就去掉中间"""
    return text if len(text) <= most else f"{text[:most // 4]}\n……中间省掉了……\n{text[-most * 3 // 4:]}"
