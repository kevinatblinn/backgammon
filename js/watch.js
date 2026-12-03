// watch.js — computer vs computer (GNUbg, Open Sage, or a random pick each move), as a teaching tool.
import * as BG from './bg.js';
import { BoardView } from './board.js';
import { Replay, stepsFor } from './replay.js';
import { mainEngine, sageEngine } from './engines.js';
import { $, h, movesTable } from './ui.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const die = () => { const a = new Uint8Array(1); do crypto.getRandomValues(a); while (a[0] >= 252); return 1 + (a[0] % 6); };
const NAMES = { gnubg: 'GNUbg', sage: 'Open Sage', random: 'Random' };

export class Watch {
  constructor() {
    this.view = new BoardView($('#watch-board'), { onClick: () => this.stopReplay() });
    this.replay = new Replay(this.view, () => ({ cube: this.cubeView() }));
    this.gen = 0;
    this.paused = false;
    this.release = null;
    this.score = { a: 0, b: 0, games: 0 };
    this.cube = { value: 1, owner: null };
    const s = BG.startBoard();
    this.a = s.me; this.b = s.opp;
    this.render({});
    this.controls('idle');
    this.drawScore();
  }

  // ---------- settings ----------
  ply() { return +$('#w-ply').value; }
  speed() { return +$('#w-speed').value; }
  cubeOn() { return $('#w-cube').checked; }
  sideName(side) { return `${NAMES[$(side === 'a' ? '#w-a' : '#w-b').value]} (${side === 'a' ? 'bottom' : 'top'})`; }
  pick(side) {
    let id = $(side === 'a' ? '#w-a' : '#w-b').value;
    if (id === 'random') id = Math.random() < 0.5 ? 'gnubg' : 'sage';
    return id === 'sage' ? { e: sageEngine, name: 'Open Sage', id } : { e: mainEngine, name: 'GNUbg', id };
  }
  other(side) { return side === 'a' ? 'b' : 'a'; }
  boardFor(side) { return side === 'a' ? { me: this.a, opp: this.b } : { me: this.b, opp: this.a }; }
  cubeFor(side) { const c = this.cube; return { value: c.value, owner: c.owner === null ? 'centre' : c.owner === side ? 'me' : 'opp' }; }
  cubeView() { return this.cubeOn() ? this.cubeFor('a') : null; }
  mayDouble(side) { return this.cubeOn() && (this.cube.owner === null || this.cube.owner === side); }

  // ---------- controls ----------
  controls(state) {
    const el = $('#w-buttons');
    el.innerHTML = '';
    const b = (label, fn, primary) => h('button', { class: primary ? 'primary' : '', onclick: fn }, label);
    if (state === 'idle' || state === 'over') el.append(b(state === 'over' ? 'Next game' : 'Start', () => this.newGame(), true));
    else if (this.paused) el.append(b('Resume', () => this.resume(), true), b('Step', () => this.step()), b('New game', () => this.newGame()));
    else el.append(b('Pause', () => this.pause(), true), b('New game', () => this.newGame()));
  }
  pause() { if (this.gen && !this.over) { this.paused = true; this.controls('run'); } }
  resume() { this.paused = false; this.stopReplay(); this.controls('run'); const r = this.release; this.release = null; r && r(); }
  step() { this.stopReplay(); const r = this.release; this.release = null; r && r(); }
  async gate(gen) {
    while (this.paused && gen === this.gen) await new Promise(r => (this.release = r));
  }
  stopReplay() {
    if (this.replayLi) { this.replayLi.classList.remove('replaying'); this.replayLi = null; this.replay.stop(); this.render({}); }
  }

  prompt(t) { $('#w-prompt').textContent = t; }
  log(text, onClick) {
    const li = h('li', {}, text);
    if (onClick) { li.classList.add('replayable'); li.title = 'Tap to replay'; li.addEventListener('click', () => onClick(li)); }
    $('#w-log').append(li);
    $('#w-log').scrollTop = 1e9;
    return li;
  }
  drawScore() {
    const el = $('#w-score');
    el.innerHTML = '';
    el.append(h('span', {}, `${this.sideName('a')} ${this.score.a}`), h('span', {}, `${this.sideName('b')} ${this.score.b}`),
      h('span', { class: 'small' }, `${this.score.games} games`));
  }
  render(extra) {
    this.lastExtra = extra;
    this.view.render({ board: { me: this.a, opp: this.b }, cube: this.cubeView(), lastMove: this.lastMove, ...extra });
  }

  // ---------- the game ----------
  async newGame() {
    const gen = ++this.gen;
    this.paused = false; this.over = false; this.stopReplay();
    const r = this.release; this.release = null; r && r();
    const s = BG.startBoard();
    this.a = s.me; this.b = s.opp;
    this.cube = { value: 1, owner: null };
    this.lastMove = [];
    $('#w-log').innerHTML = ''; $('#w-detail').innerHTML = '';
    this.drawScore();
    this.controls('run');
    if ($('#w-a').value !== 'gnubg' || $('#w-b').value !== 'gnubg' || $('#w-compare').checked) {
      this.prompt('Loading Open Sage (first time only)…');
      try { await sageEngine.ready(); } catch (e) { this.prompt('Open Sage could not load: ' + e.message); this.controls('idle'); return; }
    }
    let d1, d2;
    do { d1 = die(); d2 = die(); } while (d1 === d2);
    let side = d1 > d2 ? 'a' : 'b';
    this.prompt(`Opening roll ${d1}-${d2}: ${this.sideName(side)} goes first.`);
    let dice = [d1, d2];
    while (gen === this.gen && !this.over) {
      await this.gate(gen);
      if (gen !== this.gen) return;
      try { await this.turn(side, dice, gen); }
      catch (e) { if (gen === this.gen) { this.prompt('Engine error: ' + e.message); this.pause(); } return; }
      if (gen !== this.gen || this.over) return;
      side = this.other(side);
      dice = null;
      await sleep(this.speed());
    }
  }

  async turn(side, dice, gen) {
    const board = this.boardFor(side), opts = { plies: this.ply(), cube: this.cubeFor(side) };
    // cube decision before rolling
    if (!dice && this.mayDouble(side)) {
      const bot = this.pick(side);
      const c = await bot.e.analyzeCube(board, { plies: this.ply(), cube: this.cubeFor(side) });
      if (gen !== this.gen) return;
      if (c && c.shouldDouble) {
        const taker = this.pick(this.other(side));
        const t = taker.id === bot.id ? c : await taker.e.analyzeCube(board, { plies: this.ply(), cube: this.cubeFor(side) });
        if (gen !== this.gen) return;
        const takes = !t || t.shouldTake;
        const v = this.cube.value * 2;
        this.log(`${bot.name} (${side === 'a' ? 'bottom' : 'top'}) doubles to ${v}; ${taker.name} ${takes ? 'takes' : 'passes'}.`);
        $('#w-detail').innerHTML = '';
        $('#w-detail').append(h('p', { class: 'small' },
          `${bot.name}: ${c.proper} (no double ${c.nd.toFixed(3)}, double/take ${c.dt.toFixed(3)}). ${taker.id !== bot.id && t ? `${taker.name}: ${t.proper}.` : ''}`));
        this.render({ message: `${bot.name} doubles to ${v}` });
        this.prompt(`${this.sideName(side)} doubles to ${v}. ${this.sideName(this.other(side))} ${takes ? 'takes' : 'passes'}.`);
        await sleep(this.speed());
        if (!takes) return this.endGame(side, this.cube.value, ' (double passed)');
        this.cube = { value: v, owner: this.other(side) };
        this.render({});
        await sleep(this.speed() / 2);
        if (gen !== this.gen) return;
      }
    }
    dice = dice || [die(), die()];
    const bot = this.pick(side);
    this.prompt(`${this.sideName(side)}${bot.id !== $(side === 'a' ? '#w-a' : '#w-b').value ? ` — ${bot.name} this move` : ''} rolled ${dice[0]}-${dice[1]}…`);
    this.render({ dice, diceOwner: side === 'a' ? 'me' : 'opp' });
    const moves = await bot.e.analyzeMoves(board, dice, opts);
    if (gen !== this.gen) return;
    if (!moves.length) {
      this.log(`${bot.name} ${dice[0]}-${dice[1]}: no move`);
      await sleep(this.speed() / 2);
      return;
    }
    const chosen = moves[0];
    // second opinion from the other engine
    let verdict = null;
    if ($('#w-compare').checked && moves.length > 1) {
      const otherE = bot.e === sageEngine ? mainEngine : sageEngine;
      const otherName = otherE === sageEngine ? 'Open Sage' : 'GNUbg';
      const om = await otherE.analyzeMoves(board, dice, opts);
      if (gen !== this.gen) return;
      const rated = om.find(m => m.key === chosen.key);
      verdict = { name: otherName, best: om[0], agree: om[0].key === chosen.key, cost: rated ? om[0].eq - rated.eq : null };
    }
    const side2 = side === 'a' ? 'me' : 'opp';
    await this.replay.once({ board, dice, side: side2, yours: { steps: stepsFor(board, dice, chosen.move), text: chosen.move, label: bot.name } });
    if (gen !== this.gen) return;
    const after = BG.applyNotation(board, chosen.move);
    if (side === 'a') { this.a = after.me; this.b = after.opp; } else { this.b = after.me; this.a = after.opp; }
    this.lastMove = side === 'a' ? [] : chosen.move.split(' ').map(tok => {
      const p = tok.replace(/\(\d\)/, '').split('/').pop().replace('*', '');
      return p === 'off' ? null : { to: 23 - (parseInt(p, 10) - 1) };
    }).filter(Boolean);
    this.render({ dice, diceOwner: side2, usedDice: dice[0] === dice[1] ? [1, 1, 1, 1] : dice });

    // log + detail
    let text = `${bot.name} (${side === 'a' ? 'bottom' : 'top'}) ${dice[0]}-${dice[1]}: ${chosen.move}`;
    if (verdict && !verdict.agree) text += ` — ⚡ ${verdict.name} prefers ${verdict.best.move}${verdict.cost != null ? ` (rates this −${verdict.cost.toFixed(3)})` : ''}`;
    else if (verdict) text += ' ✓ both agree';
    const spec = {
      board, dice, side: side2, yours: { steps: stepsFor(board, dice, chosen.move), text: chosen.move, label: bot.name },
      best: verdict && !verdict.agree ? { steps: stepsFor(board, dice, verdict.best.move), text: verdict.best.move, label: verdict.name } : null,
    };
    const li = this.log(text, el => this.startReplay(el, spec));
    if (verdict && !verdict.agree) li.classList.add('disagree');
    const det = $('#w-detail');
    det.innerHTML = '';
    det.append(h('p', { class: 'small' }, `${bot.name}'s top choices for ${dice[0]}-${dice[1]}:`), movesTable(moves, { limit: 3 }));
    if (verdict) det.append(h('p', { class: verdict.agree ? 'small' : 'disagree-note' },
      verdict.agree ? `${verdict.name} agrees.` : `⚡ Disagreement: ${verdict.name} would play ${verdict.best.move}. Tap the move in the log to compare them on the board.`));
    if (verdict && !verdict.agree && $('#w-pause').checked) {
      this.pause();
      this.prompt(`The engines disagree — tap the ⚡ move in the log to compare, then Resume.`);
    }
    if (BG.offCount(after.me) === 15) {
      const t = BG.winType(after.me, after.opp);
      return this.endGame(side, t * this.cube.value, ['', '', ' with a gammon', ' with a backgammon'][t]);
    }
  }

  startReplay(li, spec) {
    this.stopReplay();
    if (!this.paused) this.pause();
    li.classList.add('replaying');
    this.replayLi = li;
    this.replay.start(spec);
  }

  endGame(side, points, how) {
    this.over = true;
    this.score[side] += points; this.score.games++;
    this.drawScore();
    const msg = `${this.sideName(side)} wins ${points} point${points > 1 ? 's' : ''}${how}.`;
    this.log(msg);
    this.prompt(msg);
    this.render({ message: `${side === 'a' ? 'Bottom' : 'Top'} wins` });
    this.paused = false;
    this.controls('over');
  }
}
