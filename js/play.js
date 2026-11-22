// play.js — money game against GNUbg.
import * as BG from './bg.js';
import { analyzeMoves, analyzeCube } from './engine.js';
import { BoardView } from './board.js';
import { MoveInput } from './input.js';
import { $, h, classify, movesTable, loadStats, saveStats, prefs } from './ui.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const die = () => {
  const a = new Uint8Array(1);
  do crypto.getRandomValues(a); while (a[0] >= 252);
  return 1 + (a[0] % 6);
};

const LEVELS = {
  beginner: { plies: 0, temp: 0.08, cubePlies: 0 },
  intermediate: { plies: 0, temp: 0.025, cubePlies: 0 },
  expert: { plies: 1, temp: 0, cubePlies: 1 },
  world: { plies: 2, temp: 0, cubePlies: 2 },
};

export class Play {
  constructor() {
    this.view = new BoardView($('#play-board'), { onClick: t => this.click(t) });
    this.gen = 0;
    this.drawScore();
    this.idle();
  }

  level() { return LEVELS[$('#p-level').value]; }
  cubeOn() { return $('#p-cube').checked; }
  cubeFor(who) {
    const { value, owner } = this.cube;
    return { value, owner: owner === 'centre' ? 'centre' : owner === who ? 'me' : 'opp' };
  }
  boardFor(who) { return who === 'h' ? { me: this.h, opp: this.c } : { me: this.c, opp: this.h }; }

  idle() {
    this.h = BG.startBoard().me; this.c = BG.startBoard().opp;
    this.cube = { value: 1, owner: 'centre' };
    this.draw({});
    this.prompt('Ready when you are.');
    this.buttons([h('button', { class: 'primary', onclick: () => this.newGame() }, 'New game')]);
  }

  newGame(from) {
    const gen = ++this.gen;
    this.input = null; this.preview = null; this.lastMove = [];
    $('#p-log').innerHTML = ''; $('#p-hint').innerHTML = '';
    if (from) {
      this.h = from.board.me.slice(); this.c = from.board.opp.slice();
      this.cube = from.cube && from.cube.value > 1 ? { value: from.cube.value, owner: from.cube.owner === 'me' ? 'h' : 'c' } : { value: 1, owner: 'centre' };
      this.log('Game started from the analyzer position.');
      if (from.dice) this.humanMove(from.dice, gen); else this.humanPreRoll(gen);
      return;
    }
    const s = BG.startBoard();
    this.h = s.me; this.c = s.opp;
    this.cube = { value: 1, owner: 'centre' };
    this.opening(gen);
  }

  async opening(gen) {
    let a, b;
    do { a = die(); b = die(); } while (a === b && this.log(`Opening roll: both rolled ${a}, rolling again.`) !== false);
    this.draw({ dice: [a, b], diceOwner: a > b ? 'me' : 'opp' });
    this.prompt(`You rolled ${a}, GNUbg rolled ${b}. ${a > b ? 'You go first.' : 'GNUbg goes first.'}`);
    this.buttons([]);
    await sleep(1100);
    if (gen !== this.gen) return;
    if (a > b) this.humanMove([a, b], gen); else this.compMove([a, b], gen);
  }

  // ---------- human ----------
  humanPreRoll(gen) {
    if (gen !== this.gen) return;
    this.input = null; this.preview = null;
    const canDouble = this.cubeOn() && (this.cube.owner === 'centre' || this.cube.owner === 'h');
    if (!canDouble && $('#p-autoroll').checked) return this.humanMove([die(), die()], gen);
    this.draw({});
    this.prompt('Your turn.');
    this.buttons([
      h('button', { class: 'primary', onclick: () => this.humanMove([die(), die()], gen) }, 'Roll'),
      canDouble ? h('button', { onclick: () => this.humanDouble(gen) }, `Double to ${this.cube.value * 2}`) : null,
    ].filter(Boolean));
  }

  async humanMove(dice, gen) {
    if (gen !== this.gen) return;
    this.dice = dice;
    this.preview = null; this.hint = null;
    $('#p-hint').innerHTML = '';
    const board = this.boardFor('h');
    this.input = new MoveInput(board, dice);
    this.input.quick = prefs().quick;
    this.analysisP = $('#p-grade').checked && !this.input.noMove ? analyzeMoves(board, dice, { plies: 2, cube: this.cubeFor('h') }) : null;
    if (this.input.noMove) {
      this.draw({ dice, diceOwner: 'me' });
      this.prompt(`You rolled ${dice[0]}-${dice[1]}: no legal move.`);
      this.log(`You: ${dice[0]}-${dice[1]} — no move`, 'me');
      this.buttons([]);
      this.input = null;
      await sleep(1400);
      return this.compTurn(gen);
    }
    this.input.autoSelect();
    this.prompt(`You rolled ${dice[0]}-${dice[1]}.`);
    this.buttons([
      h('button', { onclick: () => { this.hint = null; this.input.undo(); this.redraw(); } }, 'Undo'),
      h('button', { class: 'primary', id: 'p-done', disabled: true, onclick: () => this.humanDone(gen) }, 'Done'),
      h('button', { onclick: () => this.hint() }, 'Hint'),
    ]);
    this.redraw();
  }

  click(t) {
    if (!this.input) return;
    this.preview = null; this.hint = null;
    if (t.kind === 'dice') { this.input.swapOrder(); this.redraw(); return; }
    if (this.input.click(t)) this.redraw();
  }

  redraw() {
    if (!this.input) return;
    if (this.preview) { this.draw({ board: this.preview, dice: this.dice, diceOwner: 'me' }); return; }
    const v = this.input.viewState();
    this.draw({ ...v, diceOwner: 'me', hint: this.hint });
    const d = $('#p-done'); if (d) d.disabled = !this.input.complete;
  }

  async hint() {
    const board = this.boardFor('h');
    $('#p-hint').innerHTML = '<p class="small">Thinking…</p>';
    const moves = this.analysisP ? await this.analysisP : await analyzeMoves(board, this.dice, { plies: 2, cube: this.cubeFor('h') });
    if (!this.input) return;
    this.preview = null;
    const st = this.input.hintStep(moves[0].key);
    this.hint = st ? { from: st.from, to: st.to } : null;
    $('#p-hint').innerHTML = '';
    $('#p-hint').append(h('p', {}, h('b', {}, 'Best: '), moves[0].move, ' — the blue ring shows the first checker to move.'),
      movesTable(moves, { limit: 5, onPick: m => { this.hint = null; this.preview = BG.applyNotation(board, m.move); this.redraw(); } }),
      h('p', { class: 'small' }, 'Click a move to preview it; click the board to keep playing.'));
    this.redraw();
  }

  async humanDone(gen) {
    if (!this.input || !this.input.complete) return;
    const inp = this.input, before = this.boardFor('h'), dice = this.dice;
    this.input = null;
    this.h = inp.board.me; this.c = inp.board.opp;
    this.lastMove = [];
    $('#p-hint').innerHTML = '';
    const text = BG.formatMove(inp.steps);
    const li = this.log(`You: ${dice[0]}-${dice[1]} ${text}`, 'me');
    if (this.analysisP) {
      const yourKey = inp.resultKey;
      this.analysisP.then(moves => {
        const y = moves.find(m => m.key === yourKey);
        if (!y) return;
        const loss = moves[0].eq - y.eq, c = classify(loss);
        li.textContent = `You: ${dice[0]}-${dice[1]} ${y.move}` + (loss > 0.0005 ? ` — ${c.label} (−${loss.toFixed(3)}; best ${moves[0].move})` : ' ✓');
      });
    }
    if (BG.offCount(this.h) === 15) return this.endGame('h');
    this.compTurn(gen);
  }

  async humanDouble(gen) {
    this.buttons([]);
    this.prompt('GNUbg is considering your double…');
    const c = await analyzeCube(this.boardFor('h'), { plies: Math.max(1, this.level().cubePlies), cube: this.cubeFor('h') });
    if (gen !== this.gen) return;
    const take = !c || c.shouldTake;
    if (!take) {
      this.log(`You double to ${this.cube.value * 2}. GNUbg passes.`, 'me');
      return this.endGame('h', this.cube.value);
    }
    this.cube = { value: this.cube.value * 2, owner: 'c' };
    this.log(`You double to ${this.cube.value}. GNUbg takes.`, 'me');
    this.draw({});
    await sleep(700);
    this.humanMove([die(), die()], gen);
  }

  // ---------- computer ----------
  async compTurn(gen) {
    if (gen !== this.gen) return;
    this.draw({});
    const lv = this.level();
    if (this.cubeOn() && (this.cube.owner === 'centre' || this.cube.owner === 'c')) {
      this.prompt('GNUbg is thinking…');
      const c = await analyzeCube(this.boardFor('c'), { plies: lv.cubePlies, cube: this.cubeFor('c') });
      if (gen !== this.gen) return;
      if (c && c.shouldDouble) return this.compOffers(gen);
    }
    this.compMove([die(), die()], gen);
  }

  compOffers(gen) {
    const v = this.cube.value * 2;
    this.prompt(`GNUbg doubles to ${v}. Take or pass?`);
    this.draw({ message: `GNUbg doubles to ${v}` });
    this.buttons([
      h('button', { class: 'primary', onclick: async () => {
        this.cube = { value: v, owner: 'h' };
        this.log(`GNUbg doubles to ${v}. You take.`);
        this.buttons([]); this.draw({});
        await sleep(500);
        this.compMove([die(), die()], gen);
      } }, 'Take'),
      h('button', { onclick: () => { this.log(`GNUbg doubles to ${v}. You pass.`); this.endGame('c', this.cube.value); } }, 'Pass'),
    ]);
  }

  async compMove(dice, gen) {
    if (gen !== this.gen) return;
    this.buttons([]);
    this.prompt(`GNUbg rolled ${dice[0]}-${dice[1]}…`);
    this.draw({ dice, diceOwner: 'opp' });
    const lv = this.level();
    const board = this.boardFor('c');
    const [moves] = await Promise.all([analyzeMoves(board, dice, { plies: lv.plies, cube: this.cubeFor('c') }), sleep(700)]);
    if (gen !== this.gen) return;
    if (!moves.length) {
      this.log(`GNUbg: ${dice[0]}-${dice[1]} — no move`);
      await sleep(600);
      return this.humanPreRoll(gen);
    }
    const pick = choose(moves, lv.temp);
    const after = BG.applyNotation(board, pick.move);
    this.c = after.me; this.h = after.opp;
    this.lastMove = pick.move.split(' ').map(tok => {
      const p = tok.replace(/\(\d\)/, '').split('/').pop().replace('*', '');
      return p === 'off' ? null : { to: 23 - (parseInt(p, 10) - 1) };
    }).filter(Boolean);
    this.log(`GNUbg: ${dice[0]}-${dice[1]} ${pick.move}`);
    this.draw({ dice, diceOwner: 'opp' });
    if (BG.offCount(this.c) === 15) return this.endGame('c');
    await sleep(600);
    this.humanPreRoll(gen);
  }

  // ---------- end ----------
  endGame(winner, points) {
    this.gen++;
    this.input = null;
    const w = winner === 'h' ? this.h : this.c, l = winner === 'h' ? this.c : this.h;
    let kind = '';
    if (points == null) {
      const t = BG.winType(w, l);
      kind = [, '', ' with a gammon', ' with a backgammon'][t];
      points = t * this.cube.value;
    }
    const s = loadStats();
    s.play.games++;
    s.play[winner] += points;
    saveStats(s);
    this.drawScore();
    const msg = winner === 'h' ? `You win ${points} point${points > 1 ? 's' : ''}${kind}!` : `GNUbg wins ${points} point${points > 1 ? 's' : ''}${kind}.`;
    this.log(msg);
    this.prompt(msg);
    this.draw({ message: winner === 'h' ? 'You win!' : 'GNUbg wins' });
    this.buttons([h('button', { class: 'primary', onclick: () => this.newGame() }, 'New game')]);
  }

  drawScore() {
    const s = loadStats().play;
    const el = $('#p-score');
    el.innerHTML = '';
    el.append(h('span', {}, `You ${s.h}`), h('span', {}, `GNUbg ${s.c}`), h('span', { class: 'small' }, `${s.games} games`),
      h('button', { class: 'link', onclick: () => { const t = loadStats(); t.play = { h: 0, c: 0, games: 0 }; saveStats(t); this.drawScore(); } }, 'reset'));
  }

  draw(extra) {
    this.view.render({
      board: { me: this.h, opp: this.c },
      cube: this.cubeOn() ? { value: this.cube.value, owner: this.cube.owner === 'h' ? 'me' : this.cube.owner === 'c' ? 'opp' : 'centre' } : null,
      lastMove: this.lastMove,
      ...extra,
    });
  }

  prompt(t) { $('#p-prompt').textContent = t; }
  buttons(b) { const el = $('#p-buttons'); el.innerHTML = ''; el.append(...b); }
  log(t, cls) {
    const li = h('li', { class: cls || '' }, t);
    $('#p-log').append(li);
    $('#p-log').scrollTop = 1e9;
    return li;
  }
}

function choose(moves, temp) {
  if (!temp) return moves[0];
  const best = moves[0].eq;
  const w = moves.map(m => Math.exp(-(best - m.eq) / temp));
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < moves.length; i++) { r -= w[i]; if (r <= 0) return moves[i]; }
  return moves[0];
}
