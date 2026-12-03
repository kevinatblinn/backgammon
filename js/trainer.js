// trainer.js — checker-play and cube-decision drills.
import * as BG from './bg.js';
import { analyzeMoves, analyzeCube, analysisName } from './engines.js';
import { BoardView } from './board.js';
import { MoveInput } from './input.js';
import { $, h, classify, movesTable, cubeTable, fmtEq, recordDecision, loadStats, prefs } from './ui.js';
import { explainBlock, checkerPrompt, cubePrompt } from './explain.js';

const rand = n => Math.floor(Math.random() * n);
const rollDice = () => [1 + rand(6), 1 + rand(6)];

// Self-play from the start with GNUbg 0-ply, choosing among near-best moves for variety.
async function selfPlay(plies, stopWhen) {
  let b = BG.startBoard();
  for (let p = 0; p < plies; p++) {
    let dice = rollDice();
    if (p === 0) while (dice[0] === dice[1]) dice = rollDice();
    const moves = await analyzeMoves(b, dice, { plies: 0 });
    if (moves.length) {
      const near = moves.filter(m => m.eq >= moves[0].eq - 0.04).slice(0, 3);
      const pick = Math.random() < 0.65 ? near[0] : near[rand(near.length)];
      b = BG.applyNotation(b, pick.move);
    }
    if (BG.gameOver(b)) return null;
    b = BG.swap(b);
    if (stopWhen && stopWhen(b, p)) return b;
  }
  return b;
}

async function makePosition(phase) {
  const ph = phase === 'mixed' ? ['opening', 'middle', 'middle', 'end'][rand(4)] : phase;
  if (ph === 'opening') return { board: await selfPlay(rand(4)) || BG.startBoard(), ph };
  if (ph === 'middle') {
    const b = await selfPlay(5 + rand(22));
    return b && !BG.isRace(b) ? { board: b, ph } : null;
  }
  // endgame: late positions that still have contact (bear-ins, holding games,
  // bearing off against an anchor). Pure races are never used.
  let extra = rand(6);
  const b = await selfPlay(120, bb => BG.isRace(bb) ||
    ((BG.pips(bb.me) < 110 || BG.pips(bb.opp) < 110) && extra-- <= 0));
  return b && !BG.isRace(b) && !BG.gameOver(b) ? { board: b, ph } : null;
}

const GAP = { beginner: 0.08, classic: 0.02, master: 0 };

export class Trainer {
  constructor(onOpenAnalyzer) {
    this.view = new BoardView($('#train-board'), { onClick: t => this.onBoardClick(t) });
    this.onOpenAnalyzer = onOpenAnalyzer;
    this.session = { n: 0, loss: 0 };
    this.state = null;
    document.addEventListener('keydown', e => {
      if (!$('#tab-train').classList.contains('active') || e.target.matches('input,select,textarea')) return;
      if (e.key === 'Enter') { const p = $('#t-buttons .primary'); if (p && !p.disabled) p.click(); }
      if (e.key === 'Backspace' || e.key === 'u') { if (this.input && !this.done) { this.input.undo(); this.draw(); } }
    });
    $('#t-pips').addEventListener('change', () => this.draw());
  }

  settings() {
    return { type: $('#t-type').value, phase: $('#t-phase').value, diff: $('#t-diff').value, plies: +$('#t-ply').value };
  }

  async next(specific) {
    const tok = this.tok = (this.tok || 0) + 1;
    this.stale = () => tok !== this.tok;
    this.done = false;
    this.preview = null;
    $('#t-result').innerHTML = '';
    this.setPrompt('Finding a position…');
    this.setButtons([]);
    const s = this.settings();
    const kind = specific ? specific.scenario : (s.type === 'checker' ? 'checker' : s.type === 'cube' ? 'cube' : (Math.random() < 0.8 ? 'checker' : 'cube'));
    try {
      if (specific) await this.loadSpecific(specific);
      else if (kind === 'checker') await this.newChecker(s);
      else await this.newCube(s);
    } catch (err) {
      if (this.stale()) return;
      console.error(err);
      this.setPrompt('Something went wrong: ' + err.message);
      this.setButtons([h('button', { class: 'primary', onclick: () => this.next() }, 'Try again')]);
    }
  }

  async newChecker(s) {
    for (let tries = 0; tries < 12; tries++) {
      const pos = await makePosition(s.phase);
      if (this.stale()) return;
      if (!pos) continue;
      let dice = rollDice();
      if (pos.ph === 'opening' && BG.count(pos.board.me) === 15 && BG.positionId(pos.board) === '4HPwATDgc/ABMA')
        while (dice[0] === dice[1]) dice = rollDice();
      const legal = BG.legalMoves(pos.board, dice[0], dice[1]);
      if (legal.length < 2) continue;
      const analysis = analyzeMoves(pos.board, dice, { plies: s.plies });
      if (GAP[s.diff] > 0 && tries < 10) {
        const a = await analysis;
        if (a.length < 2 || a[0].eq - a[1].eq < GAP[s.diff]) continue;
      }
      return this.presentChecker(pos.board, dice, analysis, pos.ph);
    }
    throw new Error('could not find a suitable position');
  }

  presentChecker(board, dice, analysis, ph) {
    if (this.stale()) return;
    this.state = { scenario: 'checker', board, dice, analysis, ph };
    this.attempts = 0; this.hintUsed = false; this.hint = null; this.firstLoss = 0;
    this.input = new MoveInput(board, dice);
    this.input.quick = prefs().quick;
    this.input.autoSelect();
    this.setPrompt(`You rolled ${dice[0]}-${dice[1]}. Make your move.`);
    this.checkerButtons();
    this.draw();
  }

  checkerButtons() {
    const done = h('button', { class: 'primary', disabled: !this.input.complete, onclick: () => this.submitChecker() }, 'Done');
    this.setButtons([
      h('button', { onclick: () => { this.hint = null; this.input.undo(); this.draw(); } }, 'Undo'),
      h('button', { onclick: () => this.showHint() }, 'Hint'),
      done,
      h('button', { onclick: () => this.next() }, 'Skip'),
    ]);
  }

  async showHint() {
    if (this.done) return;
    const moves = await this.state.analysis;
    const st = this.input.hintStep(moves[0].key);
    if (this.attempts === 0) this.hintUsed = true; // only a hint before the first try skips stats
    if (!st) { this.hint = null; this.draw(); return; }
    this.hint = { from: st.from, to: st.to };
    const name = i => (i === 24 ? 'the bar' : i === -1 ? 'off' : String(i + 1));
    this.setPrompt(`Hint: move a checker from ${name(st.from)} to ${name(st.to)}.`);
    this.draw();
  }

  onBoardClick(t) {
    if (!this.state || this.done || this.state.scenario !== 'checker') return;
    if (t.kind === 'dice') { this.input.swapOrder(); this.draw(); return; }
    if (this.input.click(t)) { this.hint = null; this.draw(); }
  }

  draw() {
    const st = this.state;
    if (!st) return;
    const showPips = $('#t-pips').checked;
    if (st.scenario === 'checker') {
      if (this.preview) {
        this.view.render({ board: this.preview, dice: st.dice, usedDice: [], showPips, cube: { value: 1, owner: 'centre' } });
      } else {
        const v = this.input.viewState();
        this.view.render({ ...v, showPips, cube: { value: 1, owner: 'centre' }, hint: this.done ? null : this.hint });
        const b = $('#t-buttons .primary');
        if (b && !this.done) b.disabled = !this.input.complete;
      }
    } else {
      const cube = st.scenario === 'take' ? { value: 2, owner: 'centre' } : { value: 1, owner: 'centre' };
      this.view.render({ board: st.board, showPips, cube,
        message: st.scenario === 'take' ? 'Opponent doubles to 2' : null });
    }
  }

  async submitChecker() {
    if (!this.input.complete || this.done) return;
    this.done = true;
    this.hint = null;
    this.setPrompt('Analyzing…');
    this.setButtons([]);
    const moves = await this.state.analysis;
    const yourKey = this.input.resultKey;
    const idx = moves.findIndex(m => m.key === yourKey);
    const yours = moves[idx];
    const loss = yours ? Math.max(0, moves[0].eq - yours.eq) : 0;
    const yourText = yours ? yours.move : BG.formatMove(this.input.steps);
    this.attempts++;
    if (this.attempts === 1) {
      if (!this.hintUsed) this.record({ type: 'checker', scenario: 'checker', id: BG.positionId(this.state.board), dice: this.state.dice, loss, yours: yourText, best: moves[0].move });
      this.firstLoss = loss;
    }
    if (loss > 0.0005) return this.showAttempt(moves, idx, loss, yourText);
    this.showAnswer(moves, yourKey, yourText, true);
  }

  showAttempt(moves, idx, loss, yourText) {
    const d = this.state.dice;
    this.setPrompt(`${d[0]}-${d[1]}: you played ${yourText}`);
    const res = $('#t-result');
    res.innerHTML = '';
    res.append(h('div', { class: 'attempt' },
      h('b', {}, 'Not the top move'),
      `Your play ranks #${idx + 1} of ${moves.length} legal moves (${classify(loss).label.toLowerCase()}, −${loss.toFixed(3)}).`,
      this.attempts > 1 ? ` Try ${this.attempts}.` : ''));
    this.setButtons([
      h('button', { class: 'primary', onclick: () => this.retry() }, 'Try again'),
      h('button', { onclick: () => this.showAnswer(moves, this.input.resultKey, yourText, false) }, 'Show answer'),
      h('button', { onclick: () => this.next() }, 'Skip'),
    ]);
    this.draw();
  }

  retry() {
    this.done = false;
    this.preview = null;
    this.input.reset();
    this.input.quick = prefs().quick;
    this.input.autoSelect();
    $('#t-result').innerHTML = '';
    const d = this.state.dice;
    this.setPrompt(`Try again: ${d[0]}-${d[1]}.`);
    this.checkerButtons();
    this.draw();
  }

  showAnswer(moves, yourKey, yourText, foundBest) {
    this.done = true;
    const d = this.state.dice;
    const first = this.firstLoss || 0;
    let verdict;
    if (foundBest && this.attempts === 1) {
      verdict = h('div', { class: 'verdict best' }, h('b', {}, 'Best move'), `That is ${analysisName()}'s top choice.`);
    } else if (foundBest) {
      const c = classify(first);
      verdict = h('div', { class: 'verdict good' }, h('b', {}, `Found it on try ${this.attempts}`),
        `First try was ${c.label.toLowerCase()} (−${first.toFixed(3)}); that's what counts in your stats.`);
    } else {
      const c = classify(first);
      verdict = h('div', { class: 'verdict ' + c.id }, h('b', {}, c.label), `Best: ${moves[0].move}. Your first try lost ${first.toFixed(3)}.`);
    }
    this.setPrompt(`${d[0]}-${d[1]}: you played ${yourText}`);
    const res = $('#t-result');
    res.innerHTML = '';
    res.append(verdict,
      this.hintUsed ? h('p', { class: 'small' }, 'You used a hint, so this position wasn\'t counted in your stats.') : null,
      movesTable(moves, { yourKey, onPick: m => { this.preview = BG.applyNotation(this.state.board, m.move); this.draw(); } }),
      explainBlock(() => checkerPrompt({ board: this.state.board, dice: d, moves, yourKey })),
      h('p', { class: 'small' }, 'Click a move to see it on the board.'));
    this.setButtons([
      h('button', { class: 'primary', onclick: () => this.next() }, 'Next position'),
      h('button', { onclick: () => { this.preview = null; this.draw(); } }, 'Show my move'),
      h('button', { onclick: () => this.onOpenAnalyzer(this.state.board, this.state.dice) }, 'Open in analyzer'),
    ]);
    this.draw();
  }

  async newCube(s) {
    for (let tries = 0; tries < 15; tries++) {
      const pos = await makePosition(s.phase === 'opening' ? 'middle' : s.phase);
      if (this.stale()) return;
      if (!pos) continue;
      const take = Math.random() < 0.5;
      // analysis is always from the doubler's view
      const doubler = pos.board; // the side on roll considers doubling
      const c = await analyzeCube(doubler, { plies: s.plies });
      if (!c || c.nd == null) continue;
      const lim = tries < 12;
      if (take) { if (lim && (c.dt < 0.55 || c.dt > 1.5 || c.cubeless < 0.2)) continue; }
      else { if (lim && (Math.min(c.dt, c.dp) - c.nd < -0.15 || c.cubeless < 0.15)) continue; }
      return this.presentCube(take ? 'take' : 'double', take ? BG.swap(doubler) : doubler, c);
    }
    throw new Error('could not find a cube position');
  }

  presentCube(scenario, board, analysis) {
    if (this.stale()) return;
    this.state = { scenario, board, analysis: Promise.resolve(analysis) };
    if (scenario === 'double') {
      this.setPrompt('Your turn, before rolling. Do you double?');
      this.setButtons([
        h('button', { onclick: () => this.submitCube(false) }, 'No double'),
        h('button', { class: 'primary', onclick: () => this.submitCube(true) }, 'Double'),
      ]);
    } else {
      this.setPrompt('Your opponent doubles. Take or pass?');
      this.setButtons([
        h('button', { class: 'primary', onclick: () => this.submitCube(true) }, 'Take'),
        h('button', { onclick: () => this.submitCube(false) }, 'Pass'),
      ]);
    }
    this.draw();
  }

  async submitCube(yes) {
    if (this.done) return;
    this.done = true;
    const c = await this.state.analysis;
    const sc = this.state.scenario;
    let loss, right, yourText, bestText;
    if (sc === 'double') {
      const dEq = Math.min(c.dt, c.dp), opt = Math.max(c.nd, dEq);
      loss = opt - (yes ? dEq : c.nd);
      right = c.nd >= dEq ? 'No double' : 'Double';
      yourText = yes ? 'Double' : 'No double';
    } else {
      const opt = Math.min(c.dt, c.dp);
      loss = (yes ? c.dt : c.dp) - opt;
      right = c.dt <= c.dp ? 'Take' : 'Pass';
      yourText = yes ? 'Take' : 'Pass';
    }
    bestText = right;
    loss = Math.max(0, loss);
    const cls = classify(loss);
    this.record({ type: 'cube', scenario: sc, id: BG.positionId(this.state.board), loss, yours: yourText, best: bestText });
    this.setPrompt(`You chose: ${yourText}`);
    const res = $('#t-result');
    res.innerHTML = '';
    res.append(
      h('div', { class: 'verdict ' + cls.id }, h('b', {}, cls.label), loss > 0.0005 ? `Correct: ${right}. You lost ${loss.toFixed(3)}.` : `${right} is correct.`),
      cubeTable(c, sc === 'take' ? 'Equities are from the doubler\'s side (lower is better for you as taker).' : null),
      explainBlock(() => cubePrompt({ board: sc === 'take' ? BG.swap(this.state.board) : this.state.board, cube: c, role: sc === 'take' ? 'take' : 'double',
        question: sc === 'take' ? `The player is O and chose to ${yourText.toLowerCase()}. Explain the engine's verdict for O.` : `The player is X and chose: ${yourText}. Explain the engine's verdict.` })));
    this.setButtons([
      h('button', { class: 'primary', onclick: () => this.next() }, 'Next position'),
      h('button', { onclick: () => this.onOpenAnalyzer(sc === 'take' ? BG.swap(this.state.board) : this.state.board, null) }, 'Open in analyzer'),
    ]);
  }

  async loadSpecific(spec) {
    const board = BG.fromPositionId(spec.id);
    const plies = this.settings().plies;
    if (spec.scenario === 'checker') {
      this.presentChecker(board, spec.dice, analyzeMoves(board, spec.dice, { plies }), 'review');
    } else {
      const doubler = spec.scenario === 'take' ? BG.swap(board) : board;
      const c = await analyzeCube(doubler, { plies });
      this.presentCube(spec.scenario, board, c);
    }
  }

  record(rec) {
    recordDecision(rec);
    this.session.n++; this.session.loss += rec.loss;
    const s = loadStats();
    const all = s.checker.n + s.cube.n;
    const allLoss = s.checker.loss + s.cube.loss;
    $('#t-session').textContent = `This session: ${this.session.n} decisions, error rate ${(1000 * this.session.loss / this.session.n).toFixed(1)}. ` +
      `All time: ${all} decisions, error rate ${(1000 * allLoss / Math.max(1, all)).toFixed(1)}.`;
  }

  setPrompt(t) { $('#t-prompt').textContent = t; }
  setButtons(btns) { const b = $('#t-buttons'); b.innerHTML = ''; b.append(...btns); }
}
