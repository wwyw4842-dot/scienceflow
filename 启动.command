#!/bin/sh
# Mac 上双击这个
cd "$(dirname "$0")" || exit 1
for p in python3.14 python3.13 python3.12 python3.11 python3; do
  command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 11))' && exec "$p" start.py
done
echo "还没装 Python，或者太旧了。去 python.org 装一个新的，再双击一次。"
read -r _
