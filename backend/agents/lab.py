"""Bot 跑 Python 的地方：就在人选的文件夹里，能选几个，第一个是主的。没选就给这个对话开一个空的。

选了的文件夹随便读写，能上网，能装包。别的都看不到，包括登录文件、密钥、别人的对话，也连不上本机的服务。
Windows 上松一点：Codex 在那里只能“先都让读，再一个个禁掉”，所以禁掉的是登录文件、密钥、对话这些；本机的服务也连得上。
用 Codex 自带的沙箱隔开，见 codex/source。跑完新出来的、改过的文件，自动存一份到全组的资料。
"""
import asyncio
import contextlib
import fnmatch
import hashlib
import importlib.metadata
import json
import logging
import os
import platform
import re
import shutil
import sys
import time
from collections import defaultdict
from datetime import datetime, timezone
from itertools import count, islice
from pathlib import Path

from ..tools import Answer, Pass, Refused, Tools
from ..tools.catalog import PEOPLE
from . import lock
from .bots import ID as OWN
from .codex import cli
from .chats import place
from .events import Log
from .files import MOST, Files, clean

log_ = logging.getLogger(__name__)
LIMIT = 600            # 一段代码最多跑几秒（可通过 SF_RUN_TIMEOUT 环境变量覆盖）
SHOW, TELL = 4000, 8000      # 输出给人看多长、给 Bot 看多长
MANY = 30              # 一次最多收几个新文件
FAR = 50000            # 选的文件夹特别大时，最多看这么多个文件
FONTS = "PingFang SC, Hiragino Sans GB, Heiti TC, Microsoft YaHei, SimHei, Noto Sans CJK SC, WenQuanYi Zen Hei, DejaVu Sans"
PUB_DPI = 300          # 出版级图表默认分辨率（PDF/SVG/PNG）
DEFAULT_IGNORE_DIRS = frozenset({".git", "__pycache__", "node_modules", "venv", ".venv", ".ipynb_checkpoints", ".mypy_cache", ".pytest_cache"})
DEFAULT_IGNORE_PATTERNS = ("*.ckpt", "*.pt", "*.pth", "*.h5", "*.hdf5", "*.bam", "*.bai", "*.fastq", "*.fq", "*.safetensors", "*.onnx", "*.tmp")
SCI_PACKAGES = ("numpy", "pandas", "scipy", "statsmodels", "scikit-learn", "linearmodels", "matplotlib", "seaborn", "pyarrow", "duckdb", "openpyxl", "pypdf", "python-docx")
_PKG_SUMMARY_CACHE: dict[str, str] | None = None


def run_timeout() -> float:
    """允许通过环境变量 SF_RUN_TIMEOUT 覆盖默认执行超时（秒）。"""
    raw = (os.environ.get("SF_RUN_TIMEOUT") or "").strip()
    if raw:
        with contextlib.suppress(ValueError):
            val = float(raw)
            if val > 0:
                return val
    return float(LIMIT)


def installed_sci_packages() -> dict[str, str]:
    """返回当前 Python 环境中已安装的核心科学计算包版本摘要（进程内缓存）。"""
    global _PKG_SUMMARY_CACHE
    if _PKG_SUMMARY_CACHE is None:
        summary: dict[str, str] = {}
        for pkg in SCI_PACKAGES:
            with contextlib.suppress(importlib.metadata.PackageNotFoundError):
                summary[pkg] = importlib.metadata.version(pkg)
        _PKG_SUMMARY_CACHE = summary
    return dict(_PKG_SUMMARY_CACHE)


def pub_figure_hint() -> str:
    """出版级图表保存约定提示（300+ DPI PDF/SVG/PNG）。"""
    return "出版级图表建议同时保存矢量 PDF/SVG 与 300dpi PNG（例如 fig.savefig('fig1.pdf', bbox_inches='tight'); fig.savefig('fig1.png', dpi=300, bbox_inches='tight')）。"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def _load_sfignore(root: Path) -> list[str]:
    patterns = list(DEFAULT_IGNORE_PATTERNS)
    ignore_file = root / ".sfignore"
    if ignore_file.is_file():
        with contextlib.suppress(OSError):
            for raw in ignore_file.read_text(encoding="utf8", errors="replace").splitlines():
                line = raw.strip()
                if line and not line.startswith("#"):
                    patterns.append(line)
    return patterns


def _is_ignored(rel_posix: str, name: str, patterns: list[str], is_dir: bool = False) -> bool:
    if is_dir and name in DEFAULT_IGNORE_DIRS:
        return True
    for pat in patterns:
        dir_only = pat.endswith("/")
        clean_pat = pat.rstrip("/")
        if not clean_pat:
            continue
        if dir_only and not is_dir:
            if rel_posix.startswith(clean_pat + "/"):
                return True
            continue
        if fnmatch.fnmatch(name, clean_pat) or fnmatch.fnmatch(rel_posix, clean_pat):
            return True
        if "/" not in clean_pat and any(fnmatch.fnmatch(part, clean_pat) for part in rel_posix.split("/")):
            return True
    return False


def readable() -> list[str]:
    """除了自己的文件夹，还要能读到的：Python 本身、装好的包、字体"""
    base = Path(sys.base_prefix).resolve()
    brew = next((p for p in base.parents if (p / "Cellar").is_dir()), None)          # Homebrew 的 Python 还要用旁边的库
    found = [Path(sys.prefix), Path(sys.prefix).resolve(), base, brew, "/System/Library/Fonts", "/Library/Fonts", "/usr/share/fonts", "/etc/fonts", "/var/cache/fontconfig"]
    return list(dict.fromkeys(str(p) for p in found if p and Path(p).exists()))


WIN = os.name == "nt"
MODE = 0o777 if WIN else 0o700          # Windows 上写 0o700，沙箱里的代码自己也进不去。那边用户的文件夹本来就是各看各的


def hidden(folders: list[Path]) -> list[Path]:
    """Windows 上要禁掉的：我们自己放登录、key、对话的地方，和常见的放密钥的地方"""
    base = lock.home().parent
    found = [*(x for x in base.iterdir() if x.name != "lab"), *(Path.home() / x for x in (".codex", ".claude", ".ssh", ".aws", ".gnupg", ".config", ".netrc", ".git-credentials", "AppData/Roaming/GitHub CLI"))]
    return [x for x in found if x.exists() and not any(f == x or f.is_relative_to(x) for f in folders)]


def win(folders: list[Path], side: Path) -> str:
    rows = [*(f'{json.dumps(str(p))} = "deny"' for p in hidden(folders)), *(f'{json.dumps(str(p))} = "write"' for p in [*folders[1:], side])]
    return _config('":root" = "read"', rows)


def config(more: list[Path]) -> str:
    """more：除了主的那个，还能读写哪几个"""
    return _config('":minimal" = "read"', [*(f'{json.dumps(p)} = "read"' for p in readable()), *(f'{json.dumps(str(p))} = "write"' for p in more)])


def _config(first: str, rows: list[str]) -> str:
    can = "\n".join(rows)
    return f"""default_permissions = "lab"
[features]
network_proxy = true
[permissions.lab.filesystem]
{first}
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
        found = []
        for x in paths:
            at = Path(x).expanduser()
            if not at.is_absolute() or not at.is_dir():
                raise Refused("没有这个文件夹")
            at = at.resolve()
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
            found[0].mkdir(parents=True, exist_ok=True, mode=MODE)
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
        """现在有哪些文件。点开头的、装的依赖、以及 .sfignore 与大中间产物不算"""
        def walk():
            for root in folders:
                patterns = _load_sfignore(root)
                for at, dirs, names in os.walk(root):
                    at_path = Path(at)
                    kept_dirs = []
                    for d in dirs:
                        if d.startswith(".") or (at_path / d).is_symlink():
                            continue
                        rel_d = (at_path / d).relative_to(root).as_posix()
                        if not _is_ignored(rel_d, d, patterns, is_dir=True):
                            kept_dirs.append(d)
                    dirs[:] = kept_dirs
                    for n in names:
                        if n.startswith("."):
                            continue
                        rel_f = (at_path / n).relative_to(root).as_posix()
                        if not _is_ignored(rel_f, n, patterns, is_dir=False):
                            yield at_path / n
        found = {}
        for f in islice(walk(), FAR):
            with contextlib.suppress(OSError):
                if not f.is_symlink() and f.is_file():
                    found[f] = (f.stat().st_mtime_ns, f.stat().st_size)
        return found

    def manifest_dir(self, key: str) -> Path:
        return (self.path / "side" / key / "manifests").resolve()

    def latest_manifest(self, key: str) -> dict | None:
        mf = (self.path / "side" / key / "manifest.json").resolve()
        try:
            return json.loads(mf.read_text(encoding="utf8"))
        except (OSError, ValueError):
            return None

    # ---------- 跑 ----------

    async def run(self, p: Pass, title: str, code: str, skill: str = "", need: list[str] | None = None) -> Answer:
        id, log, (key, folders) = next(self._ids), self.tools.log, self._place(p)
        async with self._busy[folders[0]]:
            await asyncio.to_thread(self._bring, folders[0], need or [])
            log.add(p.run, "run", p.sub, id=id, title=title, skill=skill, code=code)
            out, ok, returncode, kept, left, large_refs = "没跑完，停了", False, -1, [], [], []
            started_at = datetime.now(timezone.utc).isoformat()
            t0 = time.monotonic()
            script_sha256 = hashlib.sha256(code.encode("utf8")).hexdigest()
            manifest_ref = ""
            before: dict[Path, tuple] = {}
            input_snapshot: list[dict] = []
            try:
                before = await asyncio.to_thread(self._look, folders)
                input_snapshot = await asyncio.to_thread(self._snapshot_inputs, folders, before)
                out, ok, returncode = await self._go_with_code(key, folders, code)
                after = await asyncio.to_thread(self._look, folders)
                for f in sorted((f for f, x in after.items() if before.get(f) != x), key=lambda f: after[f][0]):
                    size = after[f][1]
                    if size > MOST:
                        digest = await asyncio.to_thread(_sha256, f)
                        rel = str(f.relative_to(folders[0])) if f.is_relative_to(folders[0]) else f.name
                        large_refs.append({"name": f.name, "path": rel, "size": size, "sha256": digest})
                    elif len(kept) >= MANY:
                        left.append(f.name)
                    else:
                        digest = await asyncio.to_thread(_sha256, f)
                        tmp = self.files.new()
                        await asyncio.to_thread(shutil.copyfile, f, tmp)
                        saved = self.files.keep(tmp, f.name, p.who, "" if OWN.fullmatch(p.bot) else p.bot)      # 自己建的 Bot，别人不知道有它
                        kept.append({**saved, "sha256": digest})
            finally:
                duration_ms = round((time.monotonic() - t0) * 1000)
                finished_at = datetime.now(timezone.utc).isoformat()
                manifest_ref = await asyncio.to_thread(
                    self._write_manifest,
                    key, p, id, title, skill, script_sha256, ok, returncode, duration_ms,
                    started_at, finished_at, input_snapshot, kept, large_refs,
                )
                log.add(p.run, "ran", p.sub, id=id, ok=ok, out=_cut(out, SHOW), files=[{"id": x["id"], "name": x["name"], "src": f"/api/file/{x['id']}"} for x in kept])
        says: dict = {"跑成了": ok, "输出": _cut(out, TELL), "存下的文件": [x["name"] for x in kept]}
        if large_refs:
            says["大文件引用"] = large_refs
        if left:
            says["太多，没存"] = left
        if manifest_ref:
            says["复现清单"] = manifest_ref
        return Answer(says)

    @staticmethod
    def _snapshot_inputs(folders: list[Path], before: dict[Path, tuple]) -> list[dict]:
        """在执行用户代码前预先计算输入文件 SHA256，确保原地修改时 inputs 与 outputs 哈希可区分。"""
        inputs = []
        for f, (_, size) in list(before.items())[:50]:
            rel = str(f.relative_to(folders[0])) if f.is_relative_to(folders[0]) else f.name
            entry: dict = {"name": f.name, "path": rel, "size": size}
            if size <= 50 * 1024 * 1024:
                with contextlib.suppress(OSError):
                    entry["sha256"] = _sha256(f)
            inputs.append(entry)
        return inputs

    def _write_manifest(
        self,
        key: str,
        p: Pass,
        step_id: int,
        title: str,
        skill: str,
        script_sha256: str,
        ok: bool,
        returncode: int,
        duration_ms: int,
        started_at: str,
        finished_at: str,
        inputs: list[dict],
        kept: list[dict],
        large_refs: list[dict],
    ) -> str:
        side = (self.path / "side" / key).resolve()
        mdir = side / "manifests"
        mdir.mkdir(parents=True, exist_ok=True, mode=MODE)
        outputs = [
            {"name": x["name"], "id": x["id"], "size": x["size"], "sha256": x.get("sha256", ""), "archived": True}
            for x in kept
        ] + [
            {"name": x["name"], "path": x["path"], "size": x["size"], "sha256": x["sha256"], "archived": False, "largeRef": True}
            for x in large_refs
        ]
        manifest = {
            "run_id": p.run,
            "step_id": step_id,
            "bot": p.bot,
            "who": p.who,
            "title": title,
            "skill": skill,
            "script_sha256": script_sha256,
            "ok": ok,
            "returncode": returncode,
            "duration_ms": duration_ms,
            "started_at": started_at,
            "finished_at": finished_at,
            "python_version": platform.python_version(),
            "packages": installed_sci_packages(),
            "inputs": inputs,
            "outputs": outputs,
        }
        safe_run = re.sub(r"[^\w.-]", "_", p.run)
        fname = f"{safe_run}-{step_id}.json"
        body = json.dumps(manifest, ensure_ascii=False, indent=2)
        lock.write(mdir / fname, body)
        lock.write(side / "manifest.json", body)
        return f"manifests/{fname}"

    async def _go(self, key: str, folders: list[Path], code: str) -> tuple[str, bool]:
        out, ok, _ = await self._go_with_code(key, folders, code)
        return out, ok

    async def _go_with_code(self, key: str, folders: list[Path], code: str) -> tuple[str, bool, int]:
        side = (self.path / "side" / key).resolve()
        for d in (*(side / x for x in ("tmp", "mpl", "pkgs", "steps", "manifests")),):
            d.mkdir(parents=True, exist_ok=True, mode=MODE)
        script = side / "steps" / f"{hashlib.sha256(code.encode()).hexdigest()[:12]}.py"
        script.write_text(code, encoding="utf8")
        (side / "mpl/matplotlibrc").write_text(f"backend: Agg\nfont.family: sans-serif\nfont.sans-serif: {FONTS}\naxes.unicode_minus: False\nsavefig.dpi: {PUB_DPI}\nsavefig.bbox: tight\n", encoding="utf8")
        py_path = os.pathsep.join(filter(None, [str(side / "pkgs"), os.environ.get("PYTHONPATH", "")]))
        env = {
            **os.environ,
            "MPLCONFIGDIR": str(side / "mpl"),
            "MPLBACKEND": "Agg",
            "PYTHONPATH": py_path,
            "PIP_DISABLE_PIP_VERSION_CHECK": "1",
            "PYTHONUTF8": "1",
            "PYTHONUNBUFFERED": "1",
            "PYTHONDONTWRITEBYTECODE": "1",
            "SF_PUB_DPI": str(PUB_DPI),
            "SF_PUB_FORMATS": "pdf,svg,png",
            "SF_MANIFEST_DIR": str(side / "manifests"),
        }
        timeout_sec = run_timeout()
        p = await asyncio.create_subprocess_exec(
            sys.executable, str(script),
            cwd=folders[0], env=env,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True,
        )
        got = bytearray()

        async def pour() -> None:
            while chunk := await p.stdout.read(65536):
                got.extend(chunk)
                del got[:-1_000_000]
        try:
            async with asyncio.timeout(timeout_sec):
                await pour()
                await p.wait()
        except TimeoutError:
            mins = max(1, int(timeout_sec // 60)) if timeout_sec >= 60 else 0
            label = f"{mins} 分钟" if mins else f"{timeout_sec:g} 秒"
            return f"{_text(got, [*folders, side])}\n超过 {label}没跑完，停了", False, -1
        finally:
            lock.kill(p.pid)
            await p.wait()
        rc = p.returncode if p.returncode is not None else -1
        return _text(got, [*folders, side]), rc == 0, rc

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


async def first() -> bool:
    """Windows 第一次装好隔离，后台还要一两分钟才给所有文件夹开好权限，没开好就跑会被挡。等到真的能跑"""
    log = Log()
    lab, until = Lab(Tools(log), Files(log)), time.monotonic() + 300
    folder = lab.path / "work/first"
    folder.mkdir(parents=True, exist_ok=True, mode=MODE)
    logging.disable()
    while not (await lab._go("first", [folder.resolve()], "import pandas, matplotlib.pyplot"))[1]:
        if time.monotonic() > until:
            return False
        await asyncio.sleep(5)
    return True
