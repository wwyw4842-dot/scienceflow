"""像用户一样试安装包：解到一个带空格和中文的文件夹，启动，等页面打得开，跑一段代码，关掉。"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        at = Path(d) / "我的 软件"
        with zipfile.ZipFile(ROOT / f"dist/ScienceFlow-{sys.argv[1]}.zip") as z:
            z.extractall(at)
        app, url = at / "ScienceFlow", "http://127.0.0.1:8799"
        env = {**os.environ, "SF_PORT": "8799", "SF_CODEX_HOME": str(Path(d) / "家/codex")}
        p = subprocess.Popen([sys.executable, "start.py", "--no-open"], cwd=app, env=env)
        try:
            for _ in range(900):
                if p.poll() is not None:
                    sys.exit("启动程序自己退出了")
                try:
                    hello = urllib.request.urlopen(f"{url}/api/hello?as=jia", timeout=20).read().decode()
                    page = urllib.request.urlopen(url, timeout=5).read().decode()
                    break
                except OSError:
                    time.sleep(1)
            else:
                sys.exit("十五分钟还没开起来")
            print("开起来了", hello)
            assert '"agent"' in hello and "<div id=" in page
            python = app / (".venv/Scripts/python.exe" if os.name == "nt" else ".venv/bin/python")
            subprocess.run([str(python), "-c", TRY], cwd=app, env=env, check=True, timeout=300)
        finally:
            if os.name == "nt":
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], stdout=subprocess.DEVNULL, check=False)
            else:
                p.terminate()
                subprocess.run(["pkill", "-f", "backend.agents.page"], check=False)
            p.wait()


# 在软件自己的环境里，把一段代码放进 Codex 的沙箱里跑
TRY = """
import asyncio, tempfile
from pathlib import Path
from backend.agents.lab import Lab
from backend.agents.files import Files
from backend.agents.events import Log
from backend.tools import Tools
log = Log(); lab = Lab(Tools(log), Files(log))
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
    out, ok = asyncio.run(lab._go("try", [Path(d).resolve()], "import pandas; open('结果.csv','w',encoding='utf8').write('1'); print('跑成了')"))
    print('沙箱里跑代码：', ok, out[-1500:])
    raise SystemExit(0 if ok and (Path(d)/'结果.csv').exists() else 3)
"""

if __name__ == "__main__":
    main()
