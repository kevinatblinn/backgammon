// bg.js — backgammon rules, position IDs and move notation.
//
// Board model: { me: Array(25), opp: Array(25) }
//   `me` is always the player on roll. Index i (0..23) is point i+1 counted
//   from that player's own side (index 0 = their ace point); index 24 = bar.
//   Checkers borne off = 15 - total on board.
// A step is { from, to, die, hit } with from 24 = bar and to -1 = off.

export const BAR = 24, OFF = -1;

export function emptySide() { return new Array(25).fill(0); }

export function startBoard() {
  const a = emptySide();
  a[5] = 5; a[7] = 3; a[12] = 5; a[23] = 2;
  return { me: a.slice(), opp: a.slice() };
}

export function clone(b) { return { me: b.me.slice(), opp: b.opp.slice() }; }
export function swap(b) { return { me: b.opp.slice(), opp: b.me.slice() }; }

export function count(side) { return side.reduce((s, n) => s + n, 0); }
export function offCount(side) { return 15 - count(side); }

export function pips(side) {
  let p = 0;
  for (let i = 0; i < 24; i++) p += (i + 1) * side[i];
  return p + 25 * side[24];
}

export function isValid(b) {
  for (const s of [b.me, b.opp]) {
    if (s.some(n => n < 0) || count(s) > 15) return false;
  }
  for (let i = 0; i < 24; i++) if (b.me[i] && b.opp[23 - i]) return false;
  return true;
}

// ---------- GNU Backgammon position ID ----------
// Bit string: for each side (player NOT on roll first, then player on roll),
// for each of 25 slots: n ones followed by a zero. 80 bits, LSB-first per byte,
// base64 encoded to 14 characters.
export function positionId(b) {
  const bytes = new Uint8Array(10);
  let bit = 0;
  for (const side of [b.opp, b.me]) {
    for (let j = 0; j < 25; j++) {
      for (let k = 0; k < side[j]; k++) { bytes[bit >> 3] |= 1 << (bit & 7); bit++; }
      bit++;
    }
  }
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/=+$/, '');
}

export function fromPositionId(id) {
  id = id.trim();
  if (!/^[A-Za-z0-9+/]{14}$/.test(id)) throw new Error('A GNUbg position ID is 14 characters');
  const raw = atob(id + '==');
  const sides = [emptySide(), emptySide()];
  let side = 0, j = 0;
  for (let i = 0; i < raw.length && side < 2; i++) {
    let c = raw.charCodeAt(i);
    for (let k = 0; k < 8 && side < 2; k++, c >>= 1) {
      if (c & 1) sides[side][j]++;
      else if (++j === 25) { side++; j = 0; }
    }
  }
  const b = { opp: sides[0], me: sides[1] };
  if (!isValid(b)) throw new Error('That position ID is not a legal position');
  return b;
}

// ---------- XGID (board part only) ----------
// 26 chars: [0] = player-on-roll's opponent bar? XG: char 0 = O's bar... we
// use X = player on roll (uppercase = X). Position chars 1..24 from X's ace.
export function fromXgid(xgid) {
  const parts = xgid.replace(/^XGID=/i, '').split(':');
  const pos = parts[0];
  if (pos.length !== 26) throw new Error('XGID board part must be 26 characters');
  const top = { me: emptySide(), opp: emptySide() }; // X = uppercase
  for (let i = 0; i < 26; i++) {
    const ch = pos[i];
    if (ch === '-') continue;
    const up = ch >= 'A' && ch <= 'Z';
    const n = ch.toLowerCase().charCodeAt(0) - 96;
    if (i === 0) top.opp[24] += n;            // o bar
    else if (i === 25) top.me[24] += n;       // X bar
    else if (up) top.me[i - 1] += n;
    else top.opp[24 - i] += n;
  }
  // parts[3] = turn: 1 = X on roll, -1 = O on roll
  const turn = parts.length > 3 ? parseInt(parts[3], 10) : 1;
  let b = turn === -1 ? swap(top) : top;
  let dice = null;
  if (parts.length > 4 && /^[1-6]{2}$/.test(parts[4])) dice = [+parts[4][0], +parts[4][1]];
  if (!isValid(b)) throw new Error('That XGID is not a legal position');
  return { board: b, dice };
}

// ---------- move generation ----------
function allHome(side) {
  for (let i = 6; i < 25; i++) if (side[i]) return false;
  return true;
}

// Try to move one checker from `from` using die `d`. Mutates b; returns step or null.
function tryStep(b, from, d) {
  const me = b.me, opp = b.opp;
  if (me[from] === 0) return null;
  if (me[24] > 0 && from !== 24) return null;
  const to = from - d;
  if (to < 0) {
    if (!allHome(me)) return null;
    if (to < -1) { for (let i = from + 1; i < 6; i++) if (me[i]) return null; }
    me[from]--;
    return { from, to: OFF, die: d, hit: false };
  }
  const oi = 23 - to;
  if (opp[oi] >= 2) return null;
  const hit = opp[oi] === 1;
  me[from]--; me[to]++;
  if (hit) { opp[oi] = 0; opp[24]++; }
  return { from, to, die: d, hit };
}

export function key(b) { return b.me.join(',') + '|' + b.opp.join(','); }

// Returns array of { steps, board (result, still from mover's view), key }.
export function legalMoves(b, d1, d2) {
  const results = new Map();
  let maxUsed = 0;
  const dice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];

  function dfs(cur, remaining, steps) {
    let moved = false;
    const tried = new Set();
    for (let di = 0; di < remaining.length; di++) {
      const d = remaining[di];
      if (tried.has(d)) continue;
      tried.add(d);
      const rest = remaining.slice(0, di).concat(remaining.slice(di + 1));
      for (let from = 24; from >= 0; from--) {
        if (!cur.me[from]) continue;
        const nb = clone(cur);
        const st = tryStep(nb, from, d);
        if (!st) continue;
        moved = true;
        dfs(nb, rest, steps.concat([st]));
      }
    }
    if (!moved) {
      const k = key(cur);
      if (steps.length > maxUsed) maxUsed = steps.length;
      if (!results.has(k) || results.get(k).steps.length < steps.length) {
        results.set(k, { steps, board: cur, key: k });
      }
    }
  }
  dfs(clone(b), dice, []);

  let moves = [...results.values()].filter(m => m.steps.length === maxUsed);
  if (d1 !== d2 && maxUsed === 1) {
    const hi = Math.max(d1, d2);
    const withHi = moves.filter(m => m.steps[0].die === hi);
    if (withHi.length) moves = withHi;
  }
  return moves;
}

// Every legal full step sequence (all orders), for interactive move entry.
export function legalSequences(b, d1, d2) {
  const seqs = [];
  let maxUsed = 0;
  const dice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
  function dfs(cur, remaining, steps) {
    let moved = false;
    const tried = new Set();
    for (let di = 0; di < remaining.length; di++) {
      const d = remaining[di];
      if (tried.has(d)) continue;
      tried.add(d);
      const rest = remaining.slice(0, di).concat(remaining.slice(di + 1));
      for (let from = 24; from >= 0; from--) {
        if (!cur.me[from]) continue;
        const nb = clone(cur);
        const st = tryStep(nb, from, d);
        if (!st) continue;
        moved = true;
        dfs(nb, rest, steps.concat([st]));
      }
    }
    if (!moved) {
      if (steps.length > maxUsed) maxUsed = steps.length;
      seqs.push({ steps, board: cur });
    }
  }
  dfs(clone(b), dice, []);
  let out = seqs.filter(s => s.steps.length === maxUsed);
  if (d1 !== d2 && maxUsed === 1) {
    const hi = Math.max(d1, d2);
    const withHi = out.filter(s => s.steps[0].die === hi);
    if (withHi.length) out = withHi;
  }
  return out;
}

// Apply a single step (already known legal) to a board copy.
export function applyStep(b, st) {
  const nb = clone(b);
  nb.me[st.from]--;
  if (st.to >= 0) {
    nb.me[st.to]++;
    if (st.hit) { nb.opp[23 - st.to] = 0; nb.opp[24]++; }
  }
  return nb;
}

export function isRace(b) {
  let m = -1, o = -1;
  for (let i = 24; i >= 0; i--) if (b.me[i]) { m = i; break; }
  for (let i = 24; i >= 0; i--) if (b.opp[i]) { o = i; break; }
  return m + o < 23;
}

// ---------- notation ----------
function ptName(i) { return i === 24 ? 'bar' : i === -1 ? 'off' : String(i + 1); }

// Format steps the way GNUbg does: chain hops of one checker, mark hits, (n) repeats.
export function formatMove(steps) {
  if (!steps.length) return '(no move)';
  let segs = steps.map(s => ({ pts: [s.from, s.to], hits: [false, s.hit] }));
  // chain: a segment ending where another starts (and not off)
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < segs.length; i++) {
      const end = segs[i].pts[segs[i].pts.length - 1];
      if (end < 0) continue;
      for (let j = 0; j < segs.length; j++) {
        if (i === j || segs[j].pts[0] !== end) continue;
        // only chain if the continuation was the same checker's hop (always fine for display)
        segs[i].pts.push(...segs[j].pts.slice(1));
        segs[i].hits.push(...segs[j].hits.slice(1));
        segs.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  // GNUbg marks a hit on the first (highest-from) checker that reaches the point
  const hitPts = new Set();
  segs.forEach(s => s.pts.forEach((p, k) => { if (s.hits[k]) hitPts.add(p); }));
  segs.sort((a, b) => b.pts[0] - a.pts[0] || b.pts[b.pts.length - 1] - a.pts[a.pts.length - 1]);
  for (const s of segs) {
    for (let k = 1; k < s.pts.length; k++) {
      s.hits[k] = hitPts.has(s.pts[k]);
      if (s.hits[k]) hitPts.delete(s.pts[k]);
    }
  }
  const strs = segs.map(s => {
    let out = ptName(s.pts[0]);
    for (let k = 1; k < s.pts.length; k++) {
      const last = k === s.pts.length - 1;
      if (!last && !s.hits[k]) continue; // drop silent intermediate points
      out += '/' + ptName(s.pts[k]) + (s.hits[k] ? '*' : '');
    }
    return { out, from: s.pts[0] };
  });
  strs.sort((a, b) => b.from - a.from || (a.out < b.out ? 1 : -1));
  const groups = [];
  for (const s of strs) {
    const g = groups.find(g => g.out === s.out);
    if (g) g.n++; else groups.push({ out: s.out, n: 1 });
  }
  return groups.map(g => g.out + (g.n > 1 ? `(${g.n})` : '')).join(' ');
}

// Apply GNUbg notation (e.g. "bar/22* 13/9(2)") to board; returns new board.
export function applyNotation(b, text) {
  const nb = clone(b);
  for (const tok of text.trim().split(/\s+/)) {
    const m = tok.match(/^(.*?)(?:\((\d)\))?$/);
    const reps = m[2] ? +m[2] : 1;
    const pts = m[1].split('/').map(p => {
      const q = p.replace('*', '').toLowerCase();
      return q === 'bar' ? 24 : q === 'off' ? -1 : parseInt(q, 10) - 1;
    });
    for (let r = 0; r < reps; r++) {
      for (let k = 0; k + 1 < pts.length; k++) {
        const from = pts[k], to = pts[k + 1];
        nb.me[from]--;
        if (to >= 0) {
          nb.me[to]++;
          if (nb.opp[23 - to] === 1) { nb.opp[23 - to] = 0; nb.opp[24]++; }
        }
      }
    }
  }
  return nb;
}

export function gameOver(b) {
  if (offCount(b.me) === 15) return 'me';
  if (offCount(b.opp) === 15) return 'opp';
  return null;
}

// Points value of a finished game for the winner side array `w` vs loser `l`.
export function winType(winnerSide, loserSide) {
  if (offCount(loserSide) > 0) return 1;
  // backgammon: loser has checker on bar or in winner's home board
  // loser index i (their view) is winner's point 24-i -> winner home = loser idx 18..23
  if (loserSide[24] > 0) return 3;
  for (let i = 18; i < 24; i++) if (loserSide[i]) return 3;
  return 2;
}
