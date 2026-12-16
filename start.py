"""一步启动：python start.py。第一次会装东西、打包，以后直接打开。

要先有 Python 3.11 以上和 Node 22 以上。装的东西都在这个文件夹里，登录和对话在 ~/.scienceflow。
默认用官方编好的 Codex。python start.py --build-codex：改用 codex/source 里的源码自己编一份，要先装 Rust，第一次很久。
"""
import hashlib
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import venv
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
PORT = os.environ.get("SF_PORT") or "8766"
URL = f"http://127.0.0.1:{PORT}"
OWN = ENV / ("codex-own/codex.exe" if os.name == "nt" else "codex-own/codex")          # 自己编的 Codex


def stop(why: str) -> None:
    sys.exit(f"\n{why}")


def do(what: str, *cmd, at: Path = ROOT) -> None:
    print(f"  {what}……", flush=True)
    done = subprocess.run([shutil.which(cmd[0]) or cmd[0], *map(str, cmd[1:])], cwd=at, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf8", errors="replace")
    if done.returncode:
        stop(f"{done.stdout[-3000:]}\n\n没成：{what}。多半是网络断了，再运行一次。还不行，就把上面这段话发给 AI。")


def changed(name: str, *paths: Path):
    """这几个文件和上次装的时候比，变了没有。装成了再调返回的那个，记一笔"""
    sha = hashlib.sha256(sys.version.encode())
    for p in paths:
        for f in sorted(p.rglob("*")) if p.is_dir() else [p]:
            if f.is_file():
                sha.update(str(f.relative_to(ROOT)).encode() + f.read_bytes())
    note, now = ENV / f"sf-{name}", sha.hexdigest()
    return (lambda: note.write_text(now)) if not note.exists() or note.read_text() != now else None


def build_codex() -> None:
    """从源码编一份。编好以后，每次启动都用它；删掉 .venv/codex-own 就换回官方的"""
    rust = ROOT / "codex/source/codex-rs"
    if not rust.is_dir():
        stop("这个包里没有 Codex 的源码。从代码库下载的才有。")
    if not shutil.which("cargo"):
        stop("还没装 Rust。去 rustup.rs 装好，再运行一次。")
    # 复制一份出来编：编的时候会改锁文件，仓库里那份不动
    target, copy = Path.home() / ".cache/sf-codex-target", Path.home() / ".cache/sf-codex-src"
    shutil.rmtree(copy, ignore_errors=True)
    shutil.copytree(ROOT / "codex/source", copy, symlinks=True)
    print("  从源码编 Codex，要几十分钟，第一次还要下载很多东西……", flush=True)
    env = {"CARGO_NET_GIT_FETCH_WITH_CLI": "true", "CARGO_PROFILE_RELEASE_LTO": "off", "CARGO_PROFILE_RELEASE_DEBUG": "0", "CARGO_PROFILE_RELEASE_CODEGEN_UNITS": "16", **os.environ, "CARGO_TARGET_DIR": str(target)}
    if subprocess.call(["cargo", "build", "--release", "-p", "codex-cli", "--bin", "codex"], cwd=copy / "codex-rs", env=env):
        stop("没编成。多半是网络断了，再运行一次会接着编。不编也能用，去掉 --build-codex 就行。")
    OWN.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(target / "release" / OWN.name, OWN)
    # 它还要一个配套的小程序，得放在一起。那个自己编不了（要的零件官方没放出来），用官方包里同版本的
    if it := next((ROOT / "codex/acp/node_modules/@openai").rglob(OWN.with_stem("codex-code-mode-host").name), None):
        shutil.copy2(it, OWN.with_name(it.name))


def fence() -> None:
    """Windows 上第一次要管理员点一次头，Codex 才能把 Bot 跑的代码关在文件夹里。不点也能用，只是 Bot 不能跑代码"""
    home = Path(os.environ.get("SF_CODEX_HOME") or Path.home() / ".scienceflow/codex").resolve().parent / "lab/codex/win"
    if (home / "ready").exists():
        return
    import ctypes
    home.mkdir(parents=True, exist_ok=True)
    print("  装隔离。弹出来的窗口点“是”，然后等一两分钟……", flush=True)
    node = shutil.which("node")
    args = [str(ROOT / "codex/acp/dist/index.js"), "cli", "sandbox", "setup", "--elevated", "--user", f"{os.environ['USERDOMAIN']}\\{os.environ['USERNAME']}", "--codex-home", str(home)]
    if ctypes.windll.shell32.IsUserAnAdmin():
        bad = subprocess.call([node, *args])
    else:
        quote = lambda x: "'" + x.replace("'", "''") + "'"
        bad = subprocess.call(["powershell", "-NoProfile", "-Command", f"try {{ exit (Start-Process -FilePath {quote(node)} -ArgumentList {quote(subprocess.list2cmdline(args))} -Verb RunAs -WindowStyle Hidden -Wait -PassThru).ExitCode }} catch {{ exit 1 }}"])
    if bad or subprocess.call([str(PYTHON), "-c", "import asyncio, sys; from backend.agents.lab import first; sys.exit(not asyncio.run(first()))"], cwd=ROOT):
        print("  隔离没装成，Bot 先不能跑代码，写稿不受影响。下次打开会再问一次。", flush=True)
    else:
        (home / "ready").touch()


def ready() -> bool:
    try:
        with urllib.request.urlopen(f"{URL}/api/hello", timeout=2) as r:
            return b"agent" in r.read()
    except OSError:
        return False


def main() -> None:
    if sys.version_info < (3, 11):
        stop("Python 太旧了，要 3.11 以上。去 python.org 装一个新的。")
    if not (node := shutil.which("node")) or not shutil.which("npm"):
        stop("还没装 Node。去 nodejs.org 下载 LTS 版，装好再运行一次。")
    if int(subprocess.run([node, "-p", "process.versions.node.split('.')[0]"], capture_output=True, text=True).stdout) < 22:
        stop("Node 太旧了，要 22 以上。去 nodejs.org 装一个新的。")
    if ready():
        print(f"已经开着了：{URL}")
        webbrowser.open(URL)
        return

    if not PYTHON.exists():
        print("  第一次要装东西，几分钟……", flush=True)
        venv.create(ENV, with_pip=True)
    needs = [ROOT / "backend/agents" / x for x in ("requirements.txt", "requirements-lab.txt")]
    if done := changed("python", *needs):
        do("装 Python 的包", PYTHON, "-m", "pip", "install", "-q", *(y for x in needs for y in ("-r", x)))
        done()
    acp = ROOT / "codex/acp"
    if (done := changed("acp", acp / "src", acp / "package-lock.json")) or not (acp / "dist/index.js").exists():
        do("装 Codex", "npm", "ci", "--no-audit", "--no-fund", at=acp)
        do("打包 Codex 的连接程序", "npm", "run", "build", at=acp)
        done and done()
    if "--build-codex" in sys.argv:
        build_codex()
    if os.name == "nt":
        fence()
    web = ROOT / "frontend"
    if (done := changed("web", web / "src", web / "api.ts", web / "index.html", web / "package-lock.json")) or not (web / "dist/index.html").exists():
        do("装页面要用的包", "npm", "ci", "--no-audit", "--no-fund", at=web)
        do("打包页面", "npx", "vite", "build", at=web)
        done and done()

    def show() -> None:
        for _ in range(120):
            if ready():
                print(f"\n开好了：{URL}\n这个窗口别关。要关掉，按 Ctrl+C。", flush=True)
                if "--no-open" not in sys.argv:
                    webbrowser.open(URL)
                return
            time.sleep(0.5)
    threading.Thread(target=show, daemon=True).start()
    try:
        sys.exit(subprocess.call([str(PYTHON), "-m", "backend.agents.page"], cwd=ROOT, env={"SF_AGENT": "codex", **({"CODEX_PATH": str(OWN)} if OWN.exists() else {}), **os.environ}))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
