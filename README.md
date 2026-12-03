# Backgammon Trainer

A personal backgammon training site that runs entirely in the browser. No server, no API keys, no cost.

**Live site:** https://kevinatblinn.github.io/backgammon/

## What it does

- **Train**: drills on checker play and cube decisions (opening, middle game, endgame/race). You make your move on the board, and GNU Backgammon grades it by showing your equity loss, the classification (Good / Doubtful / Error / Blunder), and the top alternatives.
- **Analyze**: build any position yourself (or paste a GNUbg ID or XGID), set the dice and cube, and get every legal move ranked. Leave the dice blank to get a cube analysis.
- **Play**: money games against GNUbg at four strength levels, with an optional doubling cube, hints, and move grading.
- **Stats**: error rate, decision breakdown, trend chart, and a list of mistakes you can retry. Stored in your browser only.

## Engines

- **GNU Backgammon**: compiled to WebAssembly from Theodore Hwa's [gnubg-web](https://github.com/hwatheod/gnubg-web) (GPL v3).
- **Open Sage** by Mark Higgins: built from the official source, [markbgsage/bgsage](https://github.com/markbgsage/bgsage) tag v2.1.20261122, used unchanged (MPL 2.0, see `engine/sage/LICENSE-OpenSage.txt`). `engine/sage/src/sage_api.cpp` is this site's small API on top of it; `tools/build-sage.sh` rebuilds `sage.js`/`sage.wasm` and packs the production ("stage11") networks and bearoff database into `weights.bin` (13 MB, loaded only when Open Sage is first used).

Choose the analysis engine in any mode's settings; in Play the opponent can be either engine or a random pick every move; the Watch tab plays them against each other.

## How it works

The engine is [GNU Backgammon](https://www.gnu.org/software/gnubg/) compiled to WebAssembly from Theodore Hwa's [gnubg-web](https://github.com/hwatheod/gnubg-web) port. It runs in a Web Worker and is driven through GNUbg's own command language (`set board`, `set dice`, `hint`). The rest of the site is plain HTML, CSS, and JavaScript modules with no build step:

| File | Purpose |
|---|---|
| `js/bg.js` | Rules: legal moves, GNUbg position IDs, XGID import, move notation |
| `js/engine.js`, `engine/engine-worker.js` | Promise API around the GNUbg worker |
| `js/board.js` | SVG board |
| `js/input.js` | Click-to-move entry checked against all legal move orders |
| `js/trainer.js`, `js/analyze.js`, `js/play.js` | The three modes |

The move generator was cross-checked against GNUbg on 1,500 random self-play positions with zero mismatches.

## Rebuilding the engine

`engine/gnubg.{js,wasm,data}` were built from gnubg-web with Emscripten 3.1.6, using that repo's `build.sh` flags plus `-s MODULARIZE=1 -s EXPORT_NAME=createGnubg` and `ccall` in `EXPORTED_RUNTIME_METHODS`. See `tools/build-engine.sh`.

## License

GNU GPL v3 (see `LICENSE`), as required by GNU Backgammon.
