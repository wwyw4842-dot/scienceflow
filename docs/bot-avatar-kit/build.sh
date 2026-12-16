#!/bin/sh
# 把这个目录里的原图和动图裁小，放进 frontend/src/assets/avatars/。换图以后跑一次。
# 需要 ffmpeg 和 img2webp（macOS：brew install ffmpeg webp）
set -eu
cd "$(dirname "$0")"
out=../../frontend/src/assets/avatars
tmp=$(mktemp -d)
mkdir -p "$out"
for f in *.jpg; do
  n=${f%.jpg}
  # 取景：边长、左边、上边，都按整张图的比例。头顶有东西的往上取
  case $n in alert | loading) w=0.72 x=0.14 y=0.07 ;; *) w=0.66 x=0.17 y=0.16 ;; esac
  crop="crop=iw*$w:iw*$w:iw*$x:ih*$y,scale=128:128:flags=lanczos"
  ffmpeg -v error -y -i "$f" -vf "$crop" -frames:v 1 -q:v 3 "$out/$n.jpg"
  # 结尾和开头叠 0.25 秒，循环时看不出接缝
  mkdir "$tmp/$n"
  ffmpeg -v error -y -i "$n.mp4" -filter_complex \
    "[0:v]split[a][b];[a]trim=0.25:4,setpts=PTS-STARTPTS[a1];[b]trim=0:0.25,setpts=PTS-STARTPTS[b1];[a1][b1]xfade=duration=0.25:offset=3.5,$crop,fps=12" \
    "$tmp/$n/%03d.png"
  img2webp -loop 0 -lossy -q 60 -m 6 -d 83 "$tmp/$n"/*.png -o "$out/$n.webp" >/dev/null
done
rm -r "$tmp"
ls -l "$out" | awk '{print $5, $9}'
