// engine.js — promise API over the GNUbg web worker.
import { positionId, applyNotation, key, swap } from './bg.js';

// One engine = one Web Worker running GNUbg. `match` = match length (0 = money).
export function createEngine(match = 0) {
  let worker, nextId = 1, readyResolve;
  const pending = new Map();
  const ready = new Promise(r => (readyResolve = r));
  const start = () => {
    worker = new Worker('engine/engine-worker.js' + (match ? `?match=${match}` : ''));
    worker.onmessage = e => {
      const d = e.data;
      if (d.ready) { readyResolve(); return; }
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      if (d.error) { p.reject(new Error(d.error)); restart(); } else p.resolve(d.res);
    };
    worker.onerror = () => restart();
  };
  // If the engine ever crashes, start a fresh one so the app keeps working.
  const restart = () => {
    worker.terminate();
    for (const p of pending.values()) p.reject(new Error('engine restarted'));
    pending.clear();
    start();
  };
  start();
  const run = cmds => ready.then(() => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, cmds });
  }));
  return {
    match, ready, run,
    terminate: () => worker.terminate(),
    analyzeMoves: (b, d, o = {}) => analyzeMovesWith(run, b, d, o),
    analyzeCube: (b, o = {}) => analyzeCubeWith(run, b, o),
  };
}

export const mainEngine = createEngine(0);
const main = mainEngine;
export const engineReady = main.ready;
export const run = main.run;

// cube: { value: 1|2|4..., owner: 'centre'|'me'|'opp' }
function cubeCmds(cube = { value: 1, owner: 'centre' }) {
  const c = ['set cube centre', `set cube value ${cube.value || 1}`];
  if (cube.owner === 'me') c.push('set cube owner 1');
  if (cube.owner === 'opp') c.push('set cube owner 0');
  return c;
}

// match: { length, me, opp, crawford } scores from the mover's view
function matchCmds(m) {
  if (!m || !m.length) return [];
  const c = [`set score ${m.opp} ${m.me}`];
  if (m.me === m.length - 1 || m.opp === m.length - 1) c.push(`set crawford ${m.crawford ? 'on' : 'off'}`);
  return c;
}

function parseMoves(txt, board) {
  const lines = txt.split('\n');
  const res = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(\d+)\.\s+(?:Cubeful|Cubeless)?\s*(\S+)\s+(.+?)\s+Eq\.:\s+([+-]?\d+\.\d+)/);
    if (!m) continue;
    const probs = (lines[i + 1] || '').trim().match(/^([\d.]+) ([\d.]+) ([\d.]+) - ([\d.]+) ([\d.]+) ([\d.]+)/);
    const move = m[3].trim();
    res.push({
      rank: +m[1], ply: m[2], move, eq: +m[4],
      probs: probs ? probs.slice(1).map(Number) : null,
      key: key(applyNotation(board, move)),
    });
  }
  return res;
}

// All legal moves ranked by GNUbg. board is from the mover's view.
export const analyzeMoves = (b, d, o) => analyzeMovesWith(run, b, d, o);
async function analyzeMovesWith(run, board, dice, { plies = 2, cube, match } = {}) {
  const r = await run([
    `set evaluation chequerplay evaluation plies ${plies}`,
    ...matchCmds(match),
    'set turn somebody',
    'set board ' + positionId(board),
    ...cubeCmds(cube),
    `set dice ${dice[0]} ${dice[1]}`,
    'hint 9999',
  ]);
  return parseMoves(r[r.length - 1], board);
}

// Cube analysis for the player on roll (before rolling).
export const analyzeCube = (b, o) => analyzeCubeWith(run, b, o);
async function analyzeCubeWith(run, board, { plies = 2, cube, match } = {}) {
  if (match && match.crawford) return null; // no doubling (and asking crashes the engine)
  const r = await run([
    `set evaluation cubedecision evaluation plies ${plies}`,
    ...matchCmds(match),
    'set turn somebody',
    'set board ' + positionId(board),
    ...cubeCmds(cube),
    'hint',
  ]);
  const txt = r[r.length - 1];
  if (/cannot double/i.test(txt)) return null;
  const num = re => { const m = txt.match(re); return m ? +m[1] : null; };
  const probs = txt.match(/\n\s*([\d.]+) ([\d.]+) ([\d.]+) - ([\d.]+) ([\d.]+) ([\d.]+)/);
  const proper = (txt.match(/Proper cube action:\s*(.+)/) || [, ''])[1].trim();
  const res = {
    cubeless: num(/cubeless equity\s+([+-]?\d+\.\d+)/),
    nd: num(/No (?:re)?double\s+([+-]?\d+\.\d+)/),
    dt: num(/(?:Re)?[Dd]ouble, take\s+([+-]?\d+\.\d+)/),
    dp: num(/(?:Re)?[Dd]ouble, pass\s+([+-]?\d+\.\d+)/),
    proper,
    probs: probs ? probs.slice(1).map(Number) : null,
  };
  if (res.nd == null) return null;
  res.shouldDouble = /^(Re)?[Dd]ouble/.test(proper);
  res.shouldTake = res.dt != null && res.dp != null ? res.dt <= res.dp : /take|beaver/i.test(proper);
  return res;
}

// ---------- luck ----------
// Luck of a roll, GNUbg-style: equity after the best play with the roll you got,
// minus the average over all 36 rolls (30 for the opening roll, which can't be a double).
// Money-game cubeless equity at 0-ply, on the shared money worker, so it is safe in any
// match state (including the Crawford game) and costs only one quick worker call per roll.
const cubeless = p => p ? (2 * p[0] - 1) + (p[1] - p[4]) + (p[2] - p[5]) : null;
const ROLLS = [];
for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) ROLLS.push([a, b]);

export async function rollLuck(board, dice, { opening = false } = {}) {
  const rolls = ROLLS.filter(([a, b]) => !(opening && a === b));
  const cmds = ['set evaluation chequerplay evaluation plies 0', 'set turn somebody',
    'set board ' + positionId(swap(board)), 'set cube centre', 'set cube value 1', 'eval',
    'set board ' + positionId(board)];
  for (const [a, b] of rolls) cmds.push(`set dice ${a} ${b}`, 'hint 1');
  const r = await main.run(cmds);
  // eval of the unchanged position with the opponent on roll (used when a roll has no legal move)
  const st = (r[5] || '').match(/static:\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([+-]?\d+\.\d+)/);
  const stay = st ? -+st[6] : null;
  const out = r.slice(-2 * rolls.length);
  let sum = 0, wsum = 0, mine = null;
  rolls.forEach(([a, b], i) => {
    const m = parseMoves(out[2 * i + 1] || '', board)[0];
    const eq = m ? cubeless(m.probs) : stay;
    if (eq == null) return;
    const w = a === b ? 1 : 2;
    sum += w * eq; wsum += w;
    const [x, y] = dice[0] <= dice[1] ? dice : [dice[1], dice[0]];
    if (a === x && b === y) mine = eq;
  });
  if (mine == null || !wsum) return null;
  return mine - sum / wsum;
}
