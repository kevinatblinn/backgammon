// review.js — paste a game record, replay it, and have GNUbg grade both players.
import * as BG from './bg.js';
import { createEngine, mainEngine } from './engine.js';
import { analysisEngineId, sageEngine, analysisName } from './engines.js';
import { BoardView } from './board.js';
import { Replay, stepsFor } from './replay.js';
import { $, h, classify, movesTable, cubeTable, summaryCard, fmtEq } from './ui.js';
import { explainBlock, checkerPrompt, cubePrompt } from './explain.js';

// ---------- parsing ----------
// Understands logs like:
//   L6:  6-3,     (roll)        L6: 24/18,  L6: 13/11*,  L6: bar/24,  P1: 5/off   (one hop per line, or several)
//   P1: Double,   P1: Accepted / Rejected / Pass / Take
//   // Match Score AFTER round above: P1: 7, L6: 3      // Target Score: 5
const STEP_RE = /^(bar|\d{1,2})\/(\d{1,2}|off)\*?(\(\d\))?$/i;

export function parseGameLog(text) {
  const players = [];
  const events = [];
  let after = null, target = null, before = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/,\s*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('//') || line.startsWith('#')) {
      let m = line.match(/Score AFTER[^:]*:\s*(.+)/i);
      if (m) after = parseScores(m[1]);
      m = line.match(/Score BEFORE[^:]*:\s*(.+)/i);
      if (m) before = parseScores(m[1]);
      m = line.match(/Target Score:\s*(\d+)/i) || line.match(/(\d+)[- ]point match/i);
      if (m) target = +m[1];
      continue;
    }
    const m = line.match(/^([\w.-]+):\s*(.*)$/);
    if (!m) continue;
    const who = m[1], rest = m[2].trim();
    if (!players.includes(who)) players.push(who);
    const d = rest.match(/^([1-6])\s*-\s*([1-6])$/);
    if (d) { events.push({ type: 'roll', who, dice: [+d[1], +d[2]] }); continue; }
    const toks = rest.split(/\s+/);
    if (toks.length && toks.every(t => STEP_RE.test(t))) { toks.forEach(t => events.push({ type: 'step', who, text: t })); continue; }
    if (/^(re)?double/i.test(rest)) { events.push({ type: 'double', who }); continue; }
    if (/^(accept|take|took)/i.test(rest)) { events.push({ type: 'take', who }); continue; }
    if (/^(reject|decline|pass|drop|refuse)/i.test(rest)) { events.push({ type: 'pass', who }); continue; }
    if (/^resign/i.test(rest)) { events.push({ type: 'resign', who, text: rest }); continue; }
  }
  return { players, events, after, before, target };
}

function parseScores(s) {
  const out = {};
  for (const part of s.split(/[,;]/)) {
    const q = part.trim().match(/^([\w.-]+)\s*[:=]\s*(\d+)/);
    if (q) out[q[1]] = +q[2];
  }
  return out;
}

// Group events into turns and replay them, producing the list of decisions.
export function buildGame(log) {
  if (log.players.length !== 2) throw new Error(`Expected two players, found ${log.players.length} (${log.players.join(', ') || 'none'}).`);
  const [A, B] = log.players;
  const other = w => (w === A ? B : A);
  const turns = [];
  let cur = null;
  for (const ev of log.events) {
    if (ev.type === 'double') { cur = { who: ev.who, dice: null, tokens: [], double: { taken: null } }; turns.push(cur); continue; }
    if (ev.type === 'take' || ev.type === 'pass') {
      const t = [...turns].reverse().find(x => x.double && x.double.taken === null);
      if (t) t.double.taken = ev.type === 'take';
      continue;
    }
    if (ev.type === 'roll') {
      if (cur && cur.who === ev.who && cur.dice === null && cur.double) cur.dice = ev.dice;
      else { cur = { who: ev.who, dice: ev.dice, tokens: [] }; turns.push(cur); }
      continue;
    }
    if (ev.type === 'step' && cur && cur.who === ev.who) cur.tokens.push(ev.text);
  }

  const start = BG.startBoard();
  const sides = { [A]: start.me.slice(), [B]: start.opp.slice() };
  const cube = { value: 1, owner: null };
  const decisions = [];
  const problems = [];
  let result = null;
  turns.forEach((t, ti) => {
    if (result) return;
    const mover = t.who, opp = other(mover);
    const board = { me: sides[mover].slice(), opp: sides[opp].slice() };
    const cubeSnap = { value: cube.value, owner: cube.owner };
    const canCube = ti > 0 && (cube.owner === null || cube.owner === mover);
    if (canCube) decisions.push({ kind: 'cube', who: mover, board, cube: cubeSnap, doubled: !!t.double, turn: ti });
    if (t.double) {
      decisions.push({ kind: 'take', who: opp, doubler: mover, board, cube: cubeSnap, taken: t.double.taken !== false, turn: ti });
      if (t.double.taken === false) { result = { winner: mover, points: cube.value, how: 'pass' }; return; }
      cube.value *= 2; cube.owner = opp;
    }
    if (!t.dice) return;
    const played = BG.applyNotation(board, t.tokens.join(' ') || '');
    const legal = BG.legalMoves(board, t.dice[0], t.dice[1]);
    const k = BG.key(played);
    const match = legal.find(m => m.key === k);
    if (!match && legal.length && legal[0].steps.length) problems.push(`Turn ${ti + 1} (${mover} ${t.dice.join('-')}: ${t.tokens.join(' ') || 'no move'}) doesn't look like a legal move.`);
    decisions.push({ kind: 'move', who: mover, board, dice: t.dice, cube: { value: cube.value, owner: cube.owner },
      key: k, steps: match ? match.steps : [], text: match ? BG.formatMove(match.steps) : (t.tokens.join(' ') || '(no move)'),
      forced: legal.length <= 1, turn: ti });
    sides[mover] = played.me; sides[opp] = played.opp;
    if (BG.offCount(played.me) === 15) {
      const t2 = BG.winType(played.me, played.opp);
      result = { winner: mover, points: t2 * cube.value, how: ['', 'single game', 'gammon', 'backgammon'][t2] };
    }
  });

  // Match context: score before this game.
  let length = log.target || 0, pre = null;
  if (length) {
    if (log.before) pre = { [A]: log.before[A] || 0, [B]: log.before[B] || 0 };
    else if (log.after && result) {
      pre = { [A]: log.after[A] || 0, [B]: log.after[B] || 0 };
      pre[result.winner] -= result.points;
    } else pre = { [A]: 0, [B]: 0 };
    if (pre[A] < 0 || pre[B] < 0) pre = { [A]: Math.max(0, pre[A]), [B]: Math.max(0, pre[B]) };
    // can't double when you'd already win the match with the current cube; Crawford if exactly one is 1-away
    const crawford = (pre[A] === length - 1) !== (pre[B] === length - 1);
    for (const d of decisions) {
      d.match = { length, me: pre[d.who], opp: pre[other(d.who)], crawford };
    }
  }
  return { players: [A, B], decisions, result, length, pre, problems, final: sides };
}

// ---------- analysis ----------
function cubeFor(c, who) {
  return { value: c.value, owner: c.owner === null ? 'centre' : c.owner === who ? 'me' : 'opp' };
}

export async function analyzeGame(game, plies, onProgress) {
  const engine = analysisEngineId() === 'sage' ? sageEngine : game.length ? createEngine(game.length) : mainEngine;
  try {
    const todo = game.decisions;
    for (let i = 0; i < todo.length; i++) {
      const d = todo[i];
      onProgress && onProgress(i, todo.length);
      if (d.kind === 'move') {
        if (d.forced) { d.counted = false; continue; }
        const moves = await engine.analyzeMoves(d.board, d.dice, { plies, cube: cubeFor(d.cube, d.who), match: d.match });
        d.moves = moves;
        const y = moves.find(m => m.key === d.key);
        if (y) d.text = y.move;
        d.loss = y ? Math.max(0, moves[0].eq - y.eq) : null;
        d.counted = d.loss != null;
      } else {
        const doubler = d.kind === 'cube' ? d.who : d.doubler;
        if (d.match && (d.match.crawford || d.match.me + d.cube.value >= d.match.length && d.kind === 'cube')) { d.counted = false; continue; }
        const c = await engine.analyzeCube(d.board, { plies, cube: cubeFor(d.cube, doubler), match: d.kind === 'cube' ? d.match : { ...d.match, me: d.match.opp, opp: d.match.me } });
        d.cubeA = c;
        if (!c) { d.counted = false; continue; }
        const dEq = Math.min(c.dt, c.dp);
        if (d.kind === 'cube') {
          const opt = Math.max(c.nd, dEq);
          d.loss = Math.max(0, opt - (d.doubled ? dEq : c.nd));
          // like GNUbg: a no-double only counts when it was close or wrong
          d.counted = d.doubled || d.loss > 0.0005 || dEq - c.nd > -0.2;
        } else {
          d.loss = Math.max(0, (d.taken ? c.dt : c.dp) - dEq);
          d.counted = true;
        }
      }
    }
    onProgress && onProgress(todo.length, todo.length);
  } finally {
    if (engine !== mainEngine && engine !== sageEngine) engine.terminate();
  }
  return game;
}

// ---------- UI ----------
export class Review {
  constructor() {
    this.view = new BoardView($('#review-board'), { onClick: () => this.replay.stop() });
    this.replay = new Replay(this.view, () => ({ cube: this.cubeView(this.sel) }));
    this.game = null;
    this.sel = null;
    this.view.render({ board: BG.startBoard(), cube: { value: 1, owner: 'centre' } });
    $('#r-go').onclick = () => this.run();
    $('#r-mistakes').onchange = () => this.renderList();
    $('#r-prev').onclick = () => this.step(-1);
    $('#r-next').onclick = () => this.step(1);
    document.addEventListener('keydown', e => {
      if (!$('#tab-review').classList.contains('active') || e.target.matches('input,select,textarea')) return;
      if (e.key === 'ArrowRight') this.step(1);
      if (e.key === 'ArrowLeft') this.step(-1);
    });
  }

  bottom() { return $('#r-bottom').value || (this.game && this.game.players[0]); }

  async run() {
    const status = $('#r-status');
    let game;
    try {
      game = buildGame(parseGameLog($('#r-text').value));
    } catch (e) { status.textContent = e.message; return; }
    // bottom-player picker
    const sel = $('#r-bottom');
    const prev = sel.value;
    sel.innerHTML = '';
    for (const p of game.players) sel.append(h('option', { value: p }, p));
    const guess = game.players.find(p => /^(p1|you|me|player\s*1|kevin)$/i.test(p)) || game.players[0];
    sel.value = game.players.includes(prev) ? prev : guess;
    $('#r-bottom-row').hidden = false;
    const plies = +$('#r-ply').value;
    $('#r-go').disabled = true;
    $('#r-results').innerHTML = '';
    try {
      await analyzeGame(game, plies, (i, n) => { status.textContent = i < n ? `Analyzing decision ${i + 1} of ${n}…` : 'Done.'; });
    } catch (e) { status.textContent = 'Analysis failed: ' + e.message; $('#r-go').disabled = false; return; }
    $('#r-go').disabled = false;
    this.game = game;
    $('#r-input').open = false;
    this.renderResults();
    sel.onchange = () => { this.renderResults(); if (this.sel) this.show(this.sel); };
  }

  renderResults() {
    const g = this.game, root = $('#r-results');
    root.innerHTML = '';
    const [A, B] = g.players;
    const info = [];
    if (g.length) info.push(`${g.length}-point match. Score before this game: ${A} ${g.pre[A]}, ${B} ${g.pre[B]}.`);
    else info.push('Money game.');
    if (g.result) info.push(`${g.result.winner} won ${g.result.points} point${g.result.points > 1 ? 's' : ''} (${g.result.how === 'pass' ? 'double passed' : g.result.how}).`);
    root.append(h('p', {}, info.join(' ')));
    for (const p of g.problems) root.append(h('p', { class: 'small' }, '⚠ ' + p));
    const cards = h('div', { class: 'review-cards' });
    for (const p of g.players) {
      const ds = g.decisions.filter(d => d.who === p && d.counted).map(d => ({ type: d.kind === 'move' ? 'checker' : 'cube', loss: d.loss }));
      cards.append(summaryCard(`${p}${p === this.bottom() ? ' (bottom, white)' : ' (top, black)'}`, ds));
    }
    root.append(cards);
    this.renderList();
  }

  visible() {
    const only = $('#r-mistakes').checked;
    return this.game.decisions.filter(d => d.counted && (!only || d.loss >= 0.04));
  }

  renderList() {
    if (!this.game) return;
    const list = $('#r-list');
    list.innerHTML = '';
    const tbody = h('tbody');
    for (const d of this.visible()) {
      const c = classify(d.loss);
      const what = d.kind === 'move' ? `${d.dice[0]}-${d.dice[1]}: ${d.text}`
        : d.kind === 'cube' ? (d.doubled ? 'Doubles' : 'No double') : (d.taken ? 'Takes' : 'Passes');
      const best = d.kind === 'move' ? (d.loss > 0.0005 ? d.moves[0].move : '') : (d.loss > 0.0005 && d.cubeA ? d.cubeA.proper : '');
      const tr = h('tr', { class: d === this.sel ? 'sel' : '' },
        h('td', {}, d.turn + 1), h('td', {}, d.who),
        h('td', {}, what, best ? h('div', { class: 'probs' }, 'Best: ' + best) : null),
        h('td', {}, h('span', { class: 'swatch ' + c.id }), c.label),
        h('td', { class: 'num' }, d.loss > 0.0005 ? '−' + d.loss.toFixed(3) : ''));
      tr.onclick = () => this.show(d);
      d.row = tr;
      tbody.append(tr);
    }
    list.append(h('table', { class: 'moves' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Player'), h('th', {}, 'Decision'), h('th', {}, ''), h('th', { class: 'num' }, 'Loss'))), tbody));
    $('#r-nav').hidden = false;
  }

  step(dir) {
    if (!this.game) return;
    const v = this.visible();
    let i = v.indexOf(this.sel);
    i = i < 0 ? (dir > 0 ? 0 : v.length - 1) : Math.max(0, Math.min(v.length - 1, i + dir));
    if (v[i]) { this.show(v[i]); v[i].row?.scrollIntoView({ block: 'nearest' }); }
  }

  cubeView(d) {
    if (!d) return { value: 1, owner: 'centre' };
    const c = d.cube, b = this.bottom();
    return { value: c.value, owner: c.owner === null ? 'centre' : c.owner === b ? 'me' : 'opp' };
  }

  show(d) {
    this.sel = d;
    this.replay.stop();
    $('#r-list').querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
    d.row?.classList.add('sel');
    const side = d.who === this.bottom() ? 'me' : 'opp';
    const detail = $('#r-detail');
    detail.innerHTML = '';
    if (d.kind === 'move') {
      const best = d.moves && d.moves.length ? { steps: stepsFor(d.board, d.dice, d.moves[0].move), text: d.moves[0].move } : null;
      this.replay.start({ board: d.board, dice: d.dice, side, yours: { steps: d.steps, text: d.text, label: d.who }, best });
      if (d.moves) detail.append(h('p', { class: 'small' }, `${d.who} to play ${d.dice[0]}-${d.dice[1]}. Looping: move played, then ${analysisName()}'s best (blue). Tap the board to stop.`),
        movesTable(d.moves, { yourKey: d.key, limit: 6, onPick: () => {} }),
        explainBlock(() => checkerPrompt({ board: d.board, dice: d.dice, moves: d.moves, yourKey: d.key, cube: cubeFor(d.cube, d.who), match: d.match })));
    } else {
      const doubler = d.kind === 'cube' ? d.who : d.doubler;
      const viewBoard = doubler === this.bottom() ? d.board : BG.swap(d.board);
      const msg = d.kind === 'cube' ? `${d.who} ${d.doubled ? 'doubles' : 'does not double'}` : `${d.who} ${d.taken ? 'takes' : 'passes'}`;
      this.view.render({ board: viewBoard, cube: this.cubeView(d), banner: { text: msg } });
      if (d.cubeA) detail.append(cubeTable(d.cubeA, `Equities from ${doubler}'s side (the doubler).`),
        explainBlock(() => cubePrompt({ board: d.board, cube: d.cubeA, cubeState: cubeFor(d.cube, doubler),
          match: d.match && (d.kind === 'cube' ? d.match : { ...d.match, me: d.match.opp, opp: d.match.me }),
          question: d.kind === 'cube' ? `X ${d.doubled ? 'doubled' : 'did not double'}. Explain the engine's verdict.` : `O ${d.taken ? 'took' : 'passed'}. Explain the engine's verdict on the take.` })));
    }
  }
}
