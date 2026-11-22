// engine.js — promise API over the GNUbg web worker.
import { positionId, applyNotation, key } from './bg.js';

const worker = new Worker('engine/engine-worker.js');
let nextId = 1;
const pending = new Map();
let readyResolve;
export const engineReady = new Promise(r => (readyResolve = r));

worker.onmessage = e => {
  const d = e.data;
  if (d.ready) { readyResolve(); return; }
  const p = pending.get(d.id);
  if (!p) return;
  pending.delete(d.id);
  d.error ? p.reject(new Error(d.error)) : p.resolve(d.res);
};

export function run(cmds) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });    worker.postMessage({ id, cmds });
  });
}

// cube: { value: 1|2|4..., owner: 'centre'|'me'|'opp' }
function cubeCmds(cube = { value: 1, owner: 'centre' }) {
  const c = ['set cube centre', `set cube value ${cube.value || 1}`];
  if (cube.owner === 'me') c.push('set cube owner 1');
  if (cube.owner === 'opp') c.push('set cube owner 0');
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
export async function analyzeMoves(board, dice, { plies = 2, cube } = {}) {
  const r = await run([
    `set evaluation chequerplay evaluation plies ${plies}`,
    'set turn somebody',
    'set board ' + positionId(board),
    ...cubeCmds(cube),
    `set dice ${dice[0]} ${dice[1]}`,
    'hint 9999',
  ]);
  return parseMoves(r[r.length - 1], board);
}

// Cube analysis for the player on roll (before rolling).
export async function analyzeCube(board, { plies = 2, cube } = {}) {
  const r = await run([
    `set evaluation cubedecision evaluation plies ${plies}`,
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
  res.shouldDouble = /^(Re)?[Dd]ouble/.test(proper);
  res.shouldTake = res.dt != null && res.dp != null ? res.dt <= res.dp : /take|beaver/i.test(proper);
  return res;
}
