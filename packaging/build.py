"""打两个安装包，放到 dist/，下载页从那里给：python3 packaging/build.py [--server https://服务器地址]

两个包都是从仓库里挑出来的源码，解开后双击“启动”就会自己装好、打包、打开。
  Mac      带 Codex 的全部源码。“启动.command”能直接双击
  Windows  不带 Codex 源码：它的路径太长，Windows 解不开。运行用的是官方编好的同一个版本，Mac 也一样
--server：把服务器地址写进包里，登录时不用自己填。
"""
import argparse
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# 只有开发和服务器才用得到的
LEAVE = ("services/", "server.py", "packaging/", "tests/", "docs/", "frontend/tests/", "frontend/e2e/", ".github/", ".claude/rules/", "dist/", "packages/", ".pytest_cache/", "scratch/")
LEAVE_SUFFIX = (".db", ".sqlite3", ".log", ".pyc", ".tmp")


def _skip(name: str, leave: tuple[str, ...]) -> bool:
    if not name or name.startswith(leave):
        return True
    parts = Path(name).parts
    if "__pycache__" in parts or ".pytest_cache" in parts:
        return True
    base = parts[-1]
    if base.startswith(".env") and base != ".env.example":
        return True
    return name.endswith(LEAVE_SUFFIX)


def list_files(system: str) -> list[str]:
    names = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT, stdout=subprocess.PIPE, check=True,
    ).stdout.decode().split("\0")
    leave = LEAVE + (("codex/source/", "启动.command") if system == "windows" else ("启动.bat",))
    return sorted(x for x in names if not _skip(x, leave))


def build(system: str, out: Path, server: str = "") -> Path:
    to = out / f"ScienceFlow-{system}.zip"
    out.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(to, "w", zipfile.ZIP_DEFLATED) as z:
        for name in list_files(system):
            at = ROOT / name
            if at.is_symlink() or not at.is_file():
                continue
            row = zipfile.ZipInfo(f"ScienceFlow/{name}", (2026, 1, 1, 0, 0, 0))
            row.compress_type, row.create_system = zipfile.ZIP_DEFLATED, 3
            row.external_attr = (0o100755 if at.suffix in (".command", ".sh") or name.startswith("bin/") else 0o100644) << 16
            data = at.read_bytes()
            z.writestr(row, data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n") if at.suffix == ".bat" else data)
        if server:
            z.writestr("ScienceFlow/server.txt", server.strip() + "\n")
    return to


if __name__ == "__main__":
    ask = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ask.add_argument("--server", default="")
    ask.add_argument("--out", type=Path, default=ROOT / "dist")
    got = ask.parse_args()
    for system in ("mac", "windows"):
        made = build(system, got.out, got.server)
        print(f"{made}  {made.stat().st_size / 1e6:.0f} MB")
