// sage.js — Open Sage behind the same interface as the GNUbg engine
// (analyzeMoves / analyzeCube), so any part of the site can use either.
// The worker (and its 13 MB of networks) only loads the first time it's needed.
import * as BG from './bg.js';

let worker = null, nextId = 1, readyP = null;
const pending = new Map();
const listeners = new Set();
export function onSageStatus(fn) { listeners.add(fn); }
const status = s => listeners.forEach(f => f(s));

function start() {
  if (readyP) return readyP;
  status('loading');
  readyP = new Promise((resolve, reject) => {
    worker = new Worker('engine/sage/sage-worker.js');
    worker.onmessage = e => {
      const d = e.data;
      if (d.ready) { status('ready'); resolve(); return; }
      if (d.failed) { status('failed'); readyP = null; reject(new Error(d.failed)); return; }
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      d.error ? p.reject(new Error(d.error)) : p.resolve(d.res);
    };
    worker.onerror = () => { status('failed'); readyP = null; reject(new Error('Open Sage could not start')); };
  });
  return readyP;
}

function call(msg) {
  return start().then(() => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...msg });
  }));
}

// ---------- board / cube conversion ----------
function toB26(b) {
  const x = new Array(26).fill(0);
  for (let i = 0; i < 24; i++) {
    if (b.me[i]) x[i + 1] = b.me[i];
    if (b.opp[i]) x[24 - i] = -b.opp[i];
  }
  x[0] = b.opp[24]; x[25] = b.me[24];
  return x;
}
function fromB26(x) {
  const me = BG.emptySide(), opp = BG.emptySide();
  for (let p = 1; p <= 24; p++) {
    if (x[p] > 0) me[p - 1] = x[p];
    else if (x[p] < 0) opp[24 - p] = -x[p];
  }
  me[24] = x[25]; opp[24] = x[0];
  return { me, opp };
}
function cubeArgs(cube, match) {
  const c = cube || { value: 1, owner: 'centre' };
  const g = { cv: c.value || 1, co: c.owner === 'me' ? 1 : c.owner === 'opp' ? 2 : 0 };
  if (match && match.length) {
    g.a1 = Math.max(1, match.length - match.me); g.a2 = Math.max(1, match.length - match.opp); g.cr = match.crawford ? 1 : 0;
  }
  return g;
}
// Open Sage: [win, win gammon, win bg, lose gammon, lose bg] → GNUbg order [w, wg, wbg, l, lg, lbg]
const probs6 = p => [p[0], p[1], p[2], 1 - p[0], p[3], p[4]];

// Depth: the site's "plies" follow GNUbg (0 = static). Open Sage counts the static evaluation as 1-ply.
const LEVELS = [{ ply: 2, keep: 16, margin: 0.20 }, { ply: 3, keep: 8, margin: 0.12 }, { ply: 4, keep: 4, margin: 0.06 }];

async function analyzeMoves(board, dice, { plies = 2, cube, match } = {}) {
  if (!BG.count(board.me) || !BG.count(board.opp)) return [];
  const g = cubeArgs(cube, match);
  const b26 = toB26(board);
  const ms = await call({ cmd: 'moves', board: b26, d1: dice[0], d2: dice[1], g });
  if (!ms.length) return [];
  const target = Math.min(4, plies + 1);
  const plays = ms.map(m => ({ b: m.b, e: m.e, p: m.p, lvl: 1 }));
  let cur = plays.slice(), lvl = 1;
  if (plays.length > 1) {
    for (const L of LEVELS) {
      if (L.ply > target) break;
      const best = cur[0].e;
      const cands = cur.filter((c, i) => i < 2 || best - c.e <= L.margin).slice(0, L.keep);
      await Promise.all(cands.map(c => call({ cmd: 'eval', board: b26, cand: c.b, ply: L.ply, g }).then(r => { c.e = r.e; c.p = r.p; c.lvl = L.ply; })));
      lvl = L.ply;
      cur = cands.sort((a, b) => b.e - a.e);
    }
  }
  // deepest-evaluated plays first, then the rest at whatever depth they reached
  const rest = plays.filter(p => !cur.includes(p)).sort((a, b) => b.e - a.e);
  const ordered = cur.concat(rest);
  // GNUbg-style notation for each resulting position
  const legal = BG.legalMoves(board, dice[0], dice[1]);
  const byKey = new Map(legal.map(m => [m.key, m]));
  return ordered.map((p, i) => {
    const after = fromB26(p.b), key = BG.key(after), lm = byKey.get(key);
    return { rank: i + 1, ply: `Sage ${p.lvl}-ply`, move: lm ? BG.formatMove(lm.steps) : '?', eq: p.e, probs: probs6(p.p), key };
  });
}

async function analyzeCube(board, { plies = 2, cube, match } = {}) {
  if (match && match.crawford) return null;
  if (!BG.count(board.me) || !BG.count(board.opp)) return null;
  const c = cube || { value: 1, owner: 'centre' };
  if (c.owner === 'opp') return null; // can't double
  const r = await call({ cmd: 'cube', board: toB26(board), ply: Math.min(4, plies + 1), g: cubeArgs(cube, match) });
  const { nd, dt, dp } = r;
  const shouldTake = dt <= dp;
  const re = c.owner === 'me' ? 'Re' : '';
  let proper;
  if (r.should_double) proper = `${re}${re ? 'd' : 'D'}ouble, ${shouldTake ? 'take' : 'pass'}`;
  else if (nd > dp && dt > dp) proper = `Too good to ${re.toLowerCase()}double, pass`;
  else proper = `No ${re.toLowerCase()}double, ${shouldTake ? 'take' : 'pass'}`;
  const p = probs6(r.probs);
  const cubeless = p[0] - p[3] + p[1] - p[4] + p[2] - p[5];
  return { nd, dt, dp, proper, probs: p, cubeless, shouldDouble: !!r.should_double, shouldTake };
}

export const sageEngine = { name: 'Open Sage', id: 'sage', analyzeMoves, analyzeCube, ready: () => start() };
