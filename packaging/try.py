"""像用户一样试安装包：解到一个带空格和中文的文件夹，启动，等页面打得开，跑一段代码，看它碰不碰得到登录信息，关掉。"""
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    d = Path.home() / "试装 ScienceFlow"                            # 不用系统的临时文件夹：Windows 上那里沙箱进不去，和真的用起来不一样
    d.mkdir()
    try:
        at = d / "我的 软件"
        with zipfile.ZipFile(ROOT / f"dist/ScienceFlow-{sys.argv[1]}.zip") as z:
            z.extractall(at)
        app, url = at / "ScienceFlow", "http://127.0.0.1:8799"
        skill = app / ".claude/skills/scienceflow-setup/SKILL.md"
        if not skill.is_file() or "scienceflow-setup/SKILL.md" not in (app / "README.md").read_text(encoding="utf8"):
            sys.exit("安装包里缺少 README 推荐的配置 Skill")
        env = {**os.environ, "SF_PORT": "8799", "SF_CODEX_HOME": str(d / "家/codex")}
        p = subprocess.Popen([sys.executable, "start.py", "--no-open"], cwd=app, env=env, start_new_session=True)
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
                os.killpg(p.pid, signal.SIGTERM)
            p.wait()
    finally:
        shutil.rmtree(d, ignore_errors=True)


# 在软件自己的环境里，把一段代码放进 Codex 的沙箱里跑
TRY = """
import asyncio, os
from pathlib import Path
from backend.agents import lock
from backend.agents.lab import Lab
from backend.agents.files import Files
from backend.agents.events import Log
from backend.tools import Tools
log = Log(); lab = Lab(Tools(log), Files(log))
base = lock.home().parent; secret = base / 'team.json'
CODE = '''
import pandas, urllib.request
open('结果.csv', 'w', encoding='utf8').write('1'); print('能写')
try: print('看到了登录信息', open(r'SECRET', encoding='utf8').read())
except OSError: print('看不到登录信息')
print('能上网', urllib.request.urlopen('https://pypi.org/simple/six/', timeout=20).status)
'''.replace('SECRET', str(secret))
for n in range(3):
    lock.write(secret, 'SECRET')                                    # 每次都换一个新文件，看是不是每次都禁得住
    work = base.parent / f'资料 {n % 2}'; work.mkdir(exist_ok=True)
    out, ok = asyncio.run(lab._go(f'jia-{n % 2}', [work.resolve()], CODE))
    print(n, ok, out, flush=True)
    if not (ok and (work / '结果.csv').exists() and '能写' in out and '能上网 200' in out):
        for f in (base / 'lab/codex/win/.sandbox').glob('*.log'): print(f.name, *f.read_text('utf8', 'replace').splitlines()[-30:], sep='\\n')
        raise SystemExit(3)
"""

if __name__ == "__main__":
    main()
