#!/usr/bin/env bash
# Rebuild engine/gnubg.{js,wasm,data} from https://github.com/hwatheod/gnubg-web
# Usage: tools/build-engine.sh /path/to/gnubg-web
set -euo pipefail
S="$(cd "$1" && pwd)"
G="$S/glib/glib-2.62.0"
OUT="$(cd "$(dirname "$0")/../engine" && pwd)"
cd "$OUT"
emcc "$S"/gnubg/*.c "$S"/gnubg/lib/*.c "$G"/glib/*.c "$G"/glib/libcharset/*.c -O2 \
  -o gnubg.js --preload-file "$S/packaged_files@/" \
  -s MODULARIZE=1 -s EXPORT_NAME=createGnubg \
  -s 'EXPORTED_FUNCTIONS=["_malloc","_free"]' \
  -s 'EXPORTED_RUNTIME_METHODS=["getValue","setValue","HEAPU8","ccall"]' \
  -s ALLOW_MEMORY_GROWTH=1 -DGLIB_COMPILATION=1 -DWEB=1 \
  -I "$G/glib" -I "$G" -I "$G/_build/glib" -I "$S/gnubg/lib" -I "$S/gnubg" -I "$G/_build" -I "$G/glib/libcharset"
