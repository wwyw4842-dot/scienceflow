"""`science` / `python -m backend.cli` 快捷入口。"""
from pathlib import Path
import sys

ROOT = str(Path(__file__).resolve().parents[1])
if sys.path[:1] != [ROOT]:
    sys.path.insert(0, ROOT)

from backend.agents.cli import run_cli  # noqa: E402

if __name__ == "__main__":
    sys.exit(run_cli())
