#!/usr/bin/env bash
# Build engine/sage/{sage.js,sage.wasm,weights.bin,manifest.json} from Open Sage's official source.
#   git init s && cd s && git remote add origin https://github.com/markbgsage/bgsage &&
#     git fetch --depth 1 origin refs/tags/v2.1.20261122 && git checkout FETCH_HEAD
#   tools/build-sage.sh /path/to/s
# Open Sage's source is used unchanged; engine/sage/src/sage_api.cpp is this site's small API on top of it.
# Compiled with Emscripten 3.1.6 (Ubuntu's emscripten package).
set -euo pipefail
SRC="$(cd "$1" && pwd)"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$HERE/engine/sage"
OBJ="$(mktemp -d)"
F="-std=c++17 -O3 -msimd128 -DNOMINMAX -I$SRC/cpp/include -I$SRC/cpp/src"
for s in board moves strategy pubeval game benchmark encoding training multipy rollout cube cube_eval match_equity bearoff neural_net cuda_nn_stub; do
  em++ $F -c "$SRC/cpp/src/$s.cpp" -o "$OBJ/$s.o" &
  while [ "$(jobs -r | wc -l)" -ge 4 ]; do sleep 0.2; done
done
wait
em++ $F -c "$OUT/src/sage_api.cpp" -o "$OBJ/api.o"
em++ -O3 -msimd128 "$OBJ"/*.o -o "$OUT/sage.js" -sMODULARIZE=1 -sEXPORT_NAME=createSage -sENVIRONMENT=web,worker,node \
  -sFORCE_FILESYSTEM=1 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=67108864 -sTOTAL_STACK=16777216 \
  -sEXPORTED_FUNCTIONS=_sg_create,_sg_moves,_sg_eval,_sg_cube,_sg_free,_sg_error,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=FS,UTF8ToString,stringToUTF8,lengthBytesUTF8
python3 "$HERE/tools/bundle-sage-weights.py" "$SRC" "$OUT"
rm -rf "$OBJ"
ls -l "$OUT"
