#!/bin/bash
# AI-upscale the three approved Flow takes with Real-ESRGAN (realesrgan-x4plus),
# then reduce each frame to 2560x1440. Resumable: frames already finished are skipped.
# Usage (from the project root): bash studio/flow/upscale.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
R=studio/tools/realesrgan/app
PY=.venv/bin/python
WORK=studio/flow/upscaled
CLIPS=(clip1_takeA clip2_takeC clip3_takeA)
BATCH=24

for c in "${CLIPS[@]}"; do
  src="$WORK/$c/src"; done_dir="$WORK/$c/1440"
  mkdir -p "$src" "$done_dir"
  if [ -z "$(ls -A "$src" 2>/dev/null)" ]; then
    ffmpeg -loglevel error -y -i "studio/flow/takes/$c.mp4" "$src/f%04d.png"
  fi
  total=$(ls "$src" | wc -l | tr -d ' ')
  while true; do
    todo=()
    for f in $(ls "$src"); do
      [ -f "$done_dir/$f" ] || todo+=("$f")
      [ ${#todo[@]} -ge $BATCH ] && break
    done
    [ ${#todo[@]} -eq 0 ] && break
    rm -rf "$WORK/_in" "$WORK/_out"; mkdir -p "$WORK/_in" "$WORK/_out"
    for f in "${todo[@]}"; do cp "$src/$f" "$WORK/_in/"; done
    "$R/realesrgan-ncnn-vulkan" -i "$WORK/_in" -o "$WORK/_out" -n realesrgan-x4plus -m "$R/models" -f png >/dev/null 2>&1
    "$PY" -c "
import cv2, glob, os, sys
for p in sorted(glob.glob('$WORK/_out/*.png')):
    im = cv2.imread(p)
    cv2.imwrite(os.path.join('$done_dir', os.path.basename(p)), cv2.resize(im, (2560, 1440), interpolation=cv2.INTER_AREA))
"
    n=$(ls "$done_dir" | wc -l | tr -d ' ')
    echo "$(date +%H:%M:%S) $c: $n/$total frames"
  done
done
rm -rf "$WORK/_in" "$WORK/_out"
echo "ALL DONE"
