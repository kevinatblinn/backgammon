// ui.js — shared helpers: classification, tables, storage.
export const $ = s => document.querySelector(s);

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}

// GNUbg thresholds: doubtful ≥ .04, bad ≥ .08, very bad ≥ .16
export function classify(loss) {
  if (loss <= 0.0005) return { id: 'best', label: 'Best move' };
  if (loss < 0.04) return { id: 'good', label: 'Good' };
  if (loss < 0.08) return { id: 'doubtful', label: 'Doubtful' };
  if (loss < 0.16) return { id: 'error', label: 'Error' };
  return { id: 'blunder', label: 'Blunder' };
}

export const fmtEq = x => (x >= 0 ? '+' : '') + x.toFixed(3);
export const pct = x => (100 * x).toFixed(1) + '%';

// Ranked move list as a table. onPick(move) previews.
export function movesTable(moves, { yourKey, limit = 8, onPick } = {}) {
  const best = moves[0]?.eq ?? 0;
  let shown = moves.slice(0, limit);
  const yours = moves.find(m => m.key === yourKey);
  if (yours && !shown.includes(yours)) shown = shown.concat([yours]);
  const tbody = h('tbody');
  const table = h('table', { class: 'moves' },
    h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Move'), h('th', { class: 'num' }, 'Equity'), h('th', { class: 'num' }, 'Loss'))),
    tbody);
  for (const m of shown) {
    const tr = h('tr', { class: m.key === yourKey ? 'yours' : '' },
      h('td', {}, m.rank),
      h('td', {}, m.move, m.key === yourKey ? h('span', { class: 'tag' }, 'you') : null,
        m.probs ? h('div', { class: 'probs' }, `Win ${pct(m.probs[0])} · G ${pct(m.probs[1])} · BG ${pct(m.probs[2])}  |  ${m.ply}`) : null),
      h('td', { class: 'num' }, fmtEq(m.eq)),
      h('td', { class: 'num' }, m.rank === 1 ? '' : (m.eq - best).toFixed(3)));
    tr.addEventListener('click', () => {
      table.querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
      tr.classList.add('sel');
      onPick && onPick(m);
    });
    tbody.append(tr);
  }
  return table;
}

export function cubeTable(c, title) {
  const opt = Math.max(c.nd, Math.min(c.dt, c.dp));
  const row = (name, v) => h('tr', {}, h('td', {}, name), h('td', { class: 'num' }, fmtEq(v)),
    h('td', { class: 'num' }, Math.abs(v - opt) < 1e-9 ? '' : (v - opt).toFixed(3)));
  return h('div', {},
    title ? h('p', { class: 'small' }, title) : null,
    h('table', { class: 'moves cube-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Cube action'), h('th', { class: 'num' }, 'Equity'), h('th', { class: 'num' }, ''))),
      h('tbody', {}, row('No double', c.nd), row('Double, take', c.dt), row('Double, pass', c.dp))),
    h('p', {}, h('b', {}, 'Proper action: '), c.proper),
    c.probs ? h('p', { class: 'probs' }, `Cubeless: win ${pct(c.probs[0])}, gammon ${pct(c.probs[1])}, backgammon ${pct(c.probs[2])} · opp gammon ${pct(c.probs[4])}`) : null);
}

// ---------- storage ----------
const KEY = 'bgtrainer.v1';
const blank = () => ({
  checker: { n: 0, loss: 0, classes: {} },
  cube: { n: 0, loss: 0, classes: {} },
  history: [],      // { t, type, loss }
  blunders: [],     // { t, type, id, dice, scenario, loss, yours, best }
  play: { h: 0, c: 0, games: 0 },
});
export function loadStats() {
  try { return Object.assign(blank(), JSON.parse(localStorage.getItem(KEY)) || {}); }
  catch { return blank(); }
}
export function saveStats(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }
export function resetStats() { saveStats(blank()); }

export function recordDecision(rec) {
  const s = loadStats();
  const bucket = s[rec.type];
  const cls = classify(rec.loss).id;
  bucket.n++; bucket.loss += rec.loss;
  bucket.classes[cls] = (bucket.classes[cls] || 0) + 1;
  s.history.push({ t: Date.now(), type: rec.type, loss: +rec.loss.toFixed(4) });
  if (s.history.length > 1000) s.history.splice(0, s.history.length - 1000);
  if (rec.loss >= 0.08) {
    s.blunders.unshift({ t: Date.now(), ...rec, loss: +rec.loss.toFixed(4) });
    if (s.blunders.length > 200) s.blunders.length = 200;
  }
  saveStats(s);
  return s;
}

// ---------- device prefs ----------
const PKEY = 'bgtrainer.prefs';
export function prefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PKEY)) || {}; } catch {}
  if (p.quick === undefined) p.quick = matchMedia('(pointer: coarse)').matches;
  return p;
}
export function setPref(k, v) {
  const p = prefs(); p[k] = v;
  try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch {}
}

// ---------- performance summary (GNUbg rating scale, from gnubg analysis.c) ----------
const RATINGS = [[0.002, 'Supernatural'], [0.005, 'World class'], [0.008, 'Expert'], [0.012, 'Advanced'],
  [0.018, 'Intermediate'], [0.026, 'Casual player'], [0.035, 'Beginner'], [Infinity, 'Awful!']];
export function gnubgRating(errPerDecision) {
  return RATINGS.find(([t]) => errPerDecision < t)[1];
}

// decisions: [{ type: 'checker'|'cube', loss }]
// Plain-language luck rating from average luck per roll.
export function luckRating(x) {
  if (x > 0.10) return 'Very lucky';
  if (x > 0.04) return 'Lucky';
  if (x >= -0.04) return 'Even';
  if (x >= -0.10) return 'Unlucky';
  return 'Very unlucky';
}

// Dice statistics for a game or match: rolls = [{ who: 'h'|'c', dice: [a, b], blocked }].
export function rollStatsCard(title, rolls, oppName = 'Computer') {
  const card = h('div', { class: 'summary rolls' }, h('h3', {}, title));
  if (!rolls.length) { card.append(h('p', { class: 'small' }, 'No rolls yet.')); return card; }
  const side = who => {
    const r = rolls.filter(x => x.who === who);
    const doubles = r.filter(x => x.dice[0] === x.dice[1]).length;
    const pips = r.reduce((a, x) => a + (x.dice[0] === x.dice[1] ? 4 * x.dice[0] : x.dice[0] + x.dice[1]), 0);
    const faces = [0, 0, 0, 0, 0, 0];
    for (const x of r) { faces[x.dice[0] - 1]++; faces[x.dice[1] - 1]++; }
    const lucky = r.filter(x => x.luck != null);
    const luck = lucky.reduce((a, x) => a + x.luck, 0);
    const best = lucky.reduce((m, x) => (!m || x.luck > m.luck ? x : m), null);
    const worst = lucky.reduce((m, x) => (!m || x.luck < m.luck ? x : m), null);
    return { n: r.length, doubles, pips, faces, blocked: r.filter(x => x.blocked).length,
      luck, luckN: lucky.length, best, worst };
  };
  const me = side('h'), op = side('c');
  const pct = (a, b) => (b ? Math.round(100 * a / b) : 0) + '%';
  const avg = s => (s.n ? (s.pips / s.n).toFixed(2) : '—');
  const row = (label, f, note) => h('tr', {}, h('td', {}, label, note ? h('span', { class: 'small' }, ' ' + note) : null),
    h('td', { class: 'num' }, f(me)), h('td', { class: 'num' }, f(op)));
  const pipDiff = me.pips - op.pips;
  const sgn = x => (x >= 0.0005 ? '+' : x <= -0.0005 ? '−' : '') + Math.abs(x).toFixed(3);
  const perRoll = s => (s.luckN ? s.luck / s.luckN : null);
  const roll = x => x ? `${x.dice[0]}-${x.dice[1]} (${sgn(x.luck)})` : '—';
  const hasLuck = me.luckN + op.luckN > 0;
  const luckRows = hasLuck ? [
    row('Luck, total', s => (s.luckN ? sgn(s.luck) : '—')),
    row('Luck per roll', s => (s.luckN ? sgn(perRoll(s)) : '—')),
    row('Luck rating', s => (s.luckN ? luckRating(perRoll(s)) : '—')),
    row('Luckiest roll', s => roll(s.best)),
    row('Unluckiest roll', s => roll(s.worst)),
  ] : [];
  const net = me.luck - op.luck;
  card.append(
    h('table', { class: 'moves summary-table' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'You'), h('th', { class: 'num' }, oppName))),
      h('tbody', {},
        ...luckRows,
        row('Rolls', s => s.n),
        row('Doubles', s => `${s.doubles} (${pct(s.doubles, s.n)})`, 'exp. 17%'),
        row('Pips rolled', s => s.pips),
        row('Pips per roll', avg, 'exp. 8.17'),
        row('No legal move', s => s.blocked),
        ...[1, 2, 3, 4, 5, 6].map(f => row(`${f}s rolled`, s => `${s.faces[f - 1]} (${pct(s.faces[f - 1], 2 * s.n)})`)))),
    h('p', { class: 'small' }, (pipDiff === 0 ? 'You both rolled the same number of pips. '
      : `You rolled ${Math.abs(pipDiff)} pip${Math.abs(pipDiff) === 1 ? '' : 's'} ${pipDiff > 0 ? 'more' : 'fewer'} than ${oppName}. `)
      + 'Doubles count four times; the opening roll counts for whoever played it.'),
    hasLuck ? h('p', { class: 'small' }, (Math.abs(net) < 0.0005 ? 'Net luck: even. '
      : `Net luck: ${net > 0 ? 'you were' : oppName + ' was'} ${Math.abs(net).toFixed(3)} luckier. `)
      + 'Luck of a roll = equity after the best play with that roll, minus the average over all 36 rolls (GNUbg 0-ply, cubeless, per point of the cube). Positive is lucky.') : null);
  return card;
}

export function summaryCard(title, decisions) {
  const order = ['best', 'good', 'doubtful', 'error', 'blunder'];
  const labels = { best: 'Best', good: 'Good', doubtful: 'Doubtful', error: 'Error', blunder: 'Blunder' };
  const count = (type, cls) => decisions.filter(d => (!type || d.type === type) && classify(d.loss).id === cls).length;
  const n = decisions.length;
  const total = decisions.reduce((a, d) => a + d.loss, 0);
  const card = h('div', { class: 'summary' }, h('h3', {}, title));
  if (!n) {
    card.append(h('p', { class: 'small' }, 'No graded decisions. (Turn on "Grade my moves and cube decisions" in Game settings.)'));
    return card;
  }
  const rate = total / n;
  const tbody = h('tbody');
  for (const k of order) {
    tbody.append(h('tr', {}, h('td', {}, h('span', { class: 'swatch ' + k }), labels[k]),
      h('td', { class: 'num' }, count('checker', k)), h('td', { class: 'num' }, count('cube', k)), h('td', { class: 'num' }, h('b', {}, count(null, k)))));
  }
  card.append(
    h('div', { class: 'rating' }, h('span', { class: 'small' }, 'Rating (GNUbg scale)'), h('b', {}, gnubgRating(rate))),
    h('table', { class: 'moves summary-table' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'Checker'), h('th', { class: 'num' }, 'Cube'), h('th', { class: 'num' }, 'Total'))),
      tbody),
    h('div', { class: 'kv' },
      h('span', {}, 'Decisions graded'), h('span', {}, n),
      h('span', {}, 'Equity lost'), h('span', {}, total.toFixed(3)),
      h('span', {}, 'Error rate (per decision × 1000)'), h('span', {}, (1000 * rate).toFixed(1)),
      h('span', {}, 'PR (XG-style, 500 × error rate)'), h('span', {}, (500 * rate).toFixed(1))),
    h('p', { class: 'small' }, 'Forced moves and auto-played moves are not counted. Lower error rate and PR are better.'));
  return card;
}
