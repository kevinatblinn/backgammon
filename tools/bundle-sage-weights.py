"""Pack Open Sage's production ("stage11") networks and bearoff database into one file.

usage: python3 bundle-sage-weights.py <bgsage checkout> <out dir>
Writes <out>/weights.bin and <out>/manifest.json. The network list mirrors
bgsage/python/bgsage/weights.py: Stage 9's 17 standard pair nets (with the
canonical_map reuse) followed by Stage 11's seven back-game nets.
"""
import json
import os
import sys

src, out = sys.argv[1], sys.argv[2]
PAIR_PLANS = ["purerace",
              "race_race", "race_att", "race_prim", "race_anch",
              "att_race", "att_att", "att_prim", "att_anch",
              "prim_race", "prim_att", "prim_prim", "prim_anch",
              "anch_race", "anch_att", "anch_prim", "anch_anch"]
CANONICAL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 12, 13, 14, 12, 12]
EXTRA = ["sl_s11_bg_deep", "sl_s11_bg_middle", "sl_s11_bg_double", "sl_s11_bg_p3",
         "sl_s11_bg_containment", "sl_s11_bg_snake", "sl_s11_bg_massive"]
HIDDEN = [100] + [400] * 23

names = [f"sl_s9_{PAIR_PLANS[CANONICAL[i]]}.weights.best" for i in range(17)] + [e + ".weights.best" for e in EXTRA]
blob = bytearray()
nets = []
cache = {}
for name, hidden in zip(names, HIDDEN):
    if name not in cache:                       # reused nets are stored once
        data = open(os.path.join(src, "models", name), "rb").read()
        cache[name] = (len(blob), len(data))
        blob += data
    off, size = cache[name]
    nets.append({"name": name, "off": off, "size": size, "hidden": hidden})
bo = open(os.path.join(src, "data", "bearoff_1sided.db"), "rb").read()
bearoff = {"name": "bearoff_1sided.db", "off": len(blob), "size": len(bo)}
blob += bo
open(os.path.join(out, "weights.bin"), "wb").write(blob)
json.dump({"type": "backgame_pair_phased", "version": "v2.1.20261122", "nets": nets, "bearoff": bearoff, "total": len(blob)},
          open(os.path.join(out, "manifest.json"), "w"), indent=1)
print("weights.bin", len(blob), "bytes,", len(cache), "distinct nets")
