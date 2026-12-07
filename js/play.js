// play.js — money games and matches against GNUbg, Open Sage, or both at random.
import * as BG from './bg.js';
import { createEngine, mainEngine, rollLuck } from './engine.js';
import { sageEngine, analysisEngineId } from './engines.js';
import { BoardView } from './board.js';
import { MoveInput } from './input.js';
import { Replay, stepsFor } from './replay.js';
import { $, h, classify, movesTable, loadStats, saveStats, prefs, summaryCard, rollStatsCard, gnubgRating } from './ui.js';
import { explainBlock, checkerPrompt, cubePrompt } from './explain.js';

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

// All checkers in the home board (bearing off), or no contact left.
function autoEligible(b) {
  if (BG.isRace(b)) return true;
  for (let i = 6; i < 25; i++) if (b.me[i]) return false;
  return true;
}

export class Play {
  constructor() {
    this.view = new BoardView($('#play-board'), { onClick: t => this.click(t) });
    this.replay = new Replay(this.view, () => ({ cube: this.cubeView() }));
    this.gen = 0;
    this.turn = null;
    this.snaps = []; this.voided = new Set(); this.nextId = 1; this.curId = 0; this.inTurn = false; this.takebacks = 0;
    this.redoStack = [];
    this.diceQueue = []; this.qi = 0; this.recordedLen = 0;
    this.match = null;           // { length, h, c, crawfordGame, crawfordUsed, over }
    this.engine = mainEngine;
    this.cube = { value: 1, owner: 'centre' };
    this.drawScore();
    this.idle();
    $('#p-match').addEventListener('change', () => this.drawScore());
    $('#p-resign').addEventListener('click', () => this.resignMenu());
    // Ctrl/Cmd+Z = Undo, Ctrl+Y or Ctrl/Cmd+Shift+Z = Redo
    document.addEventListener('keydown', e => {
      if (!$('#tab-play').classList.contains('active') || e.target.matches('input,select,textarea')) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      const id = (k === 'z' && !e.shiftKey) ? 'p-undo-btn' : (k === 'y' || (k === 'z' && e.shiftKey)) ? 'p-redo' : null;
      if (!id) return;
      e.preventDefault();
      const b = document.getElementById(id);
      if (b && !b.disabled) b.click();
    });
  }

  level() { return LEVELS[$('#p-level').value]; }
  // Hints and grading: the engine chosen in settings (GNUbg uses this game's match-aware worker).
  coach() { return analysisEngineId() === 'sage' ? sageEngine : this.engine; }
  coachName() { return analysisEngineId() === 'sage' ? 'Open Sage' : 'GNUbg'; }
  // The opponent: GNUbg, Open Sage, or a coin flip for every decision.
  botSetting() { return $('#p-engine').value || 'gnubg'; }
  botLabel() { return { gnubg: 'GNUbg', sage: 'Open Sage', random: 'The computer' }[this.botSetting()]; }
  pickBot() {
    let id = this.botSetting();
    if (id === 'random') id = Math.random() < 0.5 ? 'gnubg' : 'sage';
    return id === 'sage' ? { e: sageEngine, name: 'Open Sage' } : { e: this.engine, name: 'GNUbg' };
  }
  cubeOn() { return $('#p-cube').checked; }
  grading() { return $('#p-grade').checked; }
  cubeFor(who) {
    const { value, owner } = this.cube;
    return { value, owner: owner === 'centre' ? 'centre' : owner === who ? 'me' : 'opp' };
  }
  matchFor(who) {
    const m = this.match;
    if (!m) return null;
    return { length: m.length, me: m[who], opp: m[who === 'h' ? 'c' : 'h'], crawford: m.crawfordGame };
  }
  opts(who, extra = {}) { return { cube: this.cubeFor(who), match: this.matchFor(who), ...extra }; }
  boardFor(who) { return who === 'h' ? { me: this.h, opp: this.c } : { me: this.c, opp: this.h }; }

  mayDouble(who) {
    if (!this.cubeOn()) return false;
    if (this.cube.owner !== 'centre' && this.cube.owner !== who) return false;
    const m = this.match;
    if (m && (m.crawfordGame || m[who] + this.cube.value >= m.length)) return false;
    return true;
  }

  idle() {
    const s = BG.startBoard();
    this.h = s.me; this.c = s.opp;
    this.draw({});
    this.prompt('Ready when you are.');
    this.buttons([h('button', { class: 'primary', onclick: () => this.newGame() }, 'Start')]);
  }

  // Start the next game, or a new match/session if the setting changed or the match ended.
  newGame(from, replay) {
    const want = +$('#p-match').value;
    const continuing = this.match && !this.match.over && this.match.length === want;
    this.replaying = !!replay;
    // Every roll of the game is kept here, in order, so Undo can replay the same dice.
    this.diceQueue = replay ? replay.rolls.map(r => ({ ...r })) : []; this.qi = 0; this.queueNoted = false;
    this.recordedLen = this.diceQueue.length;
    if (replay) {
      // Same game again: restore the score, cube and position it started from.
      this.match = replay.match ? { ...replay.match } : null;
      if (this.match) {
        this.matchDecisions.length = Math.min(this.matchDecisions.length, replay.matchDecLen);
        this.matchRolls.length = Math.min(this.matchRolls.length, replay.matchRollLen);
      }
      this.log(`— Replaying the last game with the same dice (${replay.rolls.length} rolls recorded). —`);
    } else if (!continuing) {
      if (want) {
        if (this.engine.match !== want) {
          if (this.engine !== mainEngine) this.engine.terminate();
          this.engine = createEngine(want);
        }
        this.match = { length: want, h: 0, c: 0, crawfordGame: false, crawfordUsed: false, over: false };
      } else {
        if (this.engine !== mainEngine) { this.engine.terminate(); this.engine = mainEngine; }
        this.match = null;
      }
      $('#p-log').innerHTML = '';
      if (want) this.log(`New ${want}-point match.`);
    }
    if (!continuing && !replay) { this.matchDecisions = []; this.matchRolls = []; }
    this.gameDecisions = []; this.gameRolls = [];
    this.pendingGrades = [];
    this.snaps = []; this.inTurn = false; this.takebacks = 0; this.resignDeclined = 0;
    this.redoStack = [];
    this.drawScore();
    const gen = ++this.gen;
    this.input = null; this.preview = null; this.lastMove = []; this.hint = null;
    $('#p-hint').innerHTML = '';
    if (this.match && this.match.crawfordGame) this.log('Crawford game: no doubling this game.');
    if (replay) {
      this.h = replay.h.slice(); this.c = replay.c.slice(); this.cube = { ...replay.cube };
      this.rememberStart(replay.start);
      if (replay.start === 'opening') return this.opening(gen);
      if (replay.start === 'hdice') return this.humanMove(this.roll(), gen);
      return this.humanPreRoll(gen);
    }
    if (from) {
      this.h = from.board.me.slice(); this.c = from.board.opp.slice();
      this.cube = from.cube && from.cube.value > 1 ? { value: from.cube.value, owner: from.cube.owner === 'me' ? 'h' : 'c' } : { value: 1, owner: 'centre' };
      this.log('Game started from the analyzer position.');
      this.rememberStart(from.dice ? 'hdice' : 'h');
      if (from.dice) this.humanMove(from.dice, gen); else this.humanPreRoll(gen);
      return;
    }
    const s = BG.startBoard();
    this.h = s.me; this.c = s.opp;
    this.cube = { value: 1, owner: 'centre' };
    this.rememberStart('opening');
    this.opening(gen);
  }

  // Remember how this game started, so it can be replayed with the same dice.
  rememberStart(start) {
    this.gameStart = { start, h: this.h.slice(), c: this.c.slice(), cube: { ...this.cube },
      match: this.match ? { ...this.match } : null,
      matchDecLen: this.matchDecisions.length, matchRollLen: this.matchRolls.length };
  }

  // Next roll: from this game's dice history if we've been here before (after Undo, or a
  // replay of the last game), otherwise random — and the new roll is added to the history.
  roll() {
    while (this.qi < this.diceQueue.length) {
      const r = this.diceQueue[this.qi++];
      if (!r.opening) return r.dice.slice();
    }
    if (this.recordedLen && !this.queueNoted) {
      this.queueNoted = true;
      this.log('The recorded dice have run out — fresh random dice from here.');
    }
    const dice = [die(), die()];
    this.diceQueue.push({ dice: dice.slice() }); this.qi++;
    return dice;
  }

  replaySameDice() {
    if (!this.lastGame) return;
    $('#p-hint').innerHTML = '';
    this.newGame(null, this.lastGame);
  }

  async opening(gen) {
    let a, b;
    const q = this.diceQueue[this.qi];
    if (q && q.opening) { this.qi++; [a, b] = q.dice; }
    else {
      for (;;) {
        a = die(); b = die();
        if (a !== b) break;
        this.log(`Opening roll: both rolled ${a}, rolling again.`);
      }
      this.diceQueue.splice(this.qi, 0, { dice: [a, b], opening: true }); this.qi++;
    }
    this.draw({ dice: [a, b], diceOwner: a > b ? 'me' : 'opp' });
    this.prompt(`You rolled ${a}, ${this.botLabel()} rolled ${b}. ${a > b ? 'You go first.' : `${this.botLabel()} goes first.`}`);
    this.buttons([]);
    await sleep(1100);
    if (gen !== this.gen) return;
    if (a > b) this.humanMove([a, b], gen, { opening: true }); else this.compMove([a, b], gen, true);
  }

  // ---------- human ----------
  setTurn(t) { this.turn = t; $('#p-resign').hidden = t !== 'h'; }

  takebackOn() { return $('#p-undo').checked; }

  // Called when the human's turn starts: remember the position so it can be taken back.
  beginTurn() {
    if (this.inTurn) return;
    this.inTurn = true;
    this.curId = this.nextId++;
    this.snaps.push({ id: this.curId, h: this.h.slice(), c: this.c.slice(), cube: { ...this.cube },
      logLen: $('#p-log').children.length, dice: null, lastMove: this.lastMove, qi: this.qi });
  }

  canTakeBack() { return this.takebackOn() && this.snaps.length >= (this.inTurn ? 2 : 1); }

  // Everything needed to come back to this exact spot with Redo.
  captureState() {
    const top = this.snaps[this.snaps.length - 1];
    const phase = !this.inTurn ? 'offer' : top && top.dice ? 'move' : 'pre';
    return { phase, h: this.h.slice(), c: this.c.slice(), cube: { ...this.cube }, lastMove: this.lastMove,
      qi: this.qi, snaps: this.snaps.map(x => ({ ...x })), curId: this.curId, idMark: this.nextId,
      voided: new Set(this.voided), takebacks: this.takebacks, resignDeclined: this.resignDeclined,
      logNodes: [...$('#p-log').children], doublerName: this.doublerName, dice: this.dice,
      undone: this.input ? this.input.undone.slice() : [] };
  }

  canRedo() { return !!((this.input && this.input.undone.length) || this.redoStack.length); }

  // Redo: a checker you just picked back up, or a whole turn you took back — exactly as it was,
  // with no take-back counted.
  redo() {
    if (this.input && this.input.undone.length) { this.hint = null; this.preview = null; this.input.redo(); this.redraw(); return; }
    const st = this.redoStack.pop();
    if (!st) return;
    this.stopReplay();
    // anything played since the take-back no longer counts
    const voided = new Set(st.voided);
    for (let id = st.idMark; id < this.nextId; id++) voided.add(id);
    this.voided = voided;
    this.h = st.h.slice(); this.c = st.c.slice(); this.cube = { ...st.cube }; this.lastMove = st.lastMove;
    this.qi = st.qi; this.snaps = st.snaps.map(x => ({ ...x })); this.curId = st.curId;
    this.takebacks = st.takebacks; this.resignDeclined = st.resignDeclined; this.doublerName = st.doublerName;
    $('#p-log').replaceChildren(...st.logNodes);
    $('#p-log').scrollTop = 1e9;
    $('#p-hint').innerHTML = '';
    this.input = null; this.hint = null; this.preview = null;
    const gen = ++this.gen;
    if (st.phase === 'offer') { this.inTurn = false; this.setTurn('c'); return this.compOffers(gen); }
    this.inTurn = true;
    if (st.phase === 'pre') return this.humanPreRoll(gen);
    this.humanMove(st.dice, gen, { manual: true });
    if (this.input) { this.input.undone = st.undone.slice(); this.redraw(); }
  }

  // A new decision of your own: the turns you took back can't be redone any more.
  commit() { this.redoStack = []; }

  // Take back your previous move (and GNUbg's reply). The dice stay the same — yours and the
  // computer's — so it's a retry, not a reroll. Redo puts it all back.
  takeBack() {
    if (!this.canTakeBack()) return;
    this.redoStack.push(this.captureState());
    const s = this.snaps[this.snaps.length - (this.inTurn ? 2 : 1)];
    this.snaps.length = this.snaps.indexOf(s);
    for (let id = s.id; id < this.nextId; id++) this.voided.add(id);
    this.h = s.h.slice(); this.c = s.c.slice(); this.cube = { ...s.cube }; this.lastMove = s.lastMove;
    this.qi = s.dice ? s.qiAfter : s.qi; // put back the recorded dice that were used after this point
    const log = $('#p-log');
    while (log.children.length > s.logLen) log.lastChild.remove();
    this.takebacks++;
    this.log('↩ Took back your move.', 'me');
    $('#p-hint').innerHTML = '';
    this.stopReplay();
    this.inTurn = false;
    const gen = ++this.gen;
    if (s.dice) this.humanMove(s.dice, gen, { manual: true }); else this.humanPreRoll(gen); // manual: let you retry it yourself
  }

  undoButton() {
    return this.takebackOn() ? h('button', { id: 'p-undo-btn', disabled: !this.canTakeBack(), onclick: () => this.takeBack() }, 'Undo') : null;
  }
  redoButton(always = false) {
    return always || this.takebackOn() ? h('button', { id: 'p-redo', disabled: !this.canRedo(), title: 'Put back what you undid', onclick: () => this.redo() }, 'Redo') : null;
  }

  humanPreRoll(gen) {
    if (gen !== this.gen) return;
    this.beginTurn();
    this.setTurn('h');
    this.input = null; this.preview = null; this.hint = null;
    const canDouble = this.mayDouble('h');
    if (!canDouble && $('#p-autoroll').checked) return this.humanMove(this.roll(), gen);
    // In a race or bear-off, offer Auto: roll and let the engine play it in one tap.
    // Roll on this screen always means "I'll move myself" (the auto-play setting only
    // applies when the roll screen is skipped).
    const rollAuto = autoEligible(this.boardFor('h'));
    // grade the double / no-double decision in the background
    this.cubeCheck = canDouble && this.grading() ? this.coach().analyzeCube(this.boardFor('h'), this.opts('h', { plies: 2 })) : null;
    this.draw({});
    this.prompt('Your turn.');
    this.buttons([
      h('button', { class: 'primary', onclick: () => { this.gradeNoDouble(); this.humanMove(this.roll(), gen, { manual: true }); } }, 'Roll'),
      rollAuto ? h('button', { title: 'Roll, then let the engine play the move', onclick: () => { this.gradeNoDouble(); this.humanMove(this.roll(), gen, { auto: true }); } }, 'Auto') : null,
      canDouble ? h('button', { onclick: () => { this.commit(); this.humanDouble(gen); } }, `Double to ${this.cube.value * 2}`) : null,
      this.undoButton(),
      this.redoButton(),
    ].filter(Boolean));
  }

  // Record a graded decision for the game/match summary.
  // Taken-back decisions stay in the list (Redo can bring them back) and are filtered out on reading.
  note(type, loss, id = this.curId) {
    const d = { type, loss, id };
    this.gameDecisions.push(d);
    this.matchDecisions.push(d);
  }
  // Record a roll for the dice statistics in the summary (taken-back rolls are dropped later).
  noteRoll(who, dice, board, opening = false) {
    const r = { who, dice, id: this.curId, blocked: false, luck: null, opening };
    // luck is worked out in the background; the summary waits for it
    this.track(rollLuck(board, dice, { opening }).then(l => { r.luck = l; }));
    this.gameRolls.push(r);
    this.matchRolls.push(r);
    return r;
  }
  rollsOf(list) { return (list || []).filter(r => !this.voided.has(r.id)); }
  decsOf(list) { return (list || []).filter(d => !this.voided.has(d.id)); }
  track(p) { this.pendingGrades.push(p.catch(() => {})); return p; }

  gradeNoDouble() {
    const id = this.curId;
    const p = this.cubeCheck;
    this.cubeCheck = null;
    if (!p) return;
    this.track(p.then(c => {
      if (!c) return;
      const dEq = Math.min(c.dt, c.dp), loss = Math.max(0, dEq - c.nd);
      // like GNUbg, only count no-double decisions that were close (or wrong)
      if (loss > 0.0005 || dEq - c.nd > -0.2) this.note('cube', loss, id);
      if (loss > 0.0005 && !this.voided.has(id)) {
        const cls = classify(loss);
        this.log(`You didn't double — ${cls.label} (−${loss.toFixed(3)}). ${this.coachName()}: ${c.proper}.`, 'me cube-' + cls.id);
        this.cubeVerdict(cls, `You should have doubled. ${this.coachName()}: ${c.proper}.`, loss);
      }
    }));
  }

  async humanMove(dice, gen, { auto = false, manual = false, opening = false } = {}) {
    if (gen !== this.gen) return;
    this.beginTurn();
    const snap = this.snaps[this.snaps.length - 1];
    const roll = snap.dice ? null : this.noteRoll('h', dice, this.boardFor('h'), opening); // a retry after Undo reuses the same roll
    if (!snap.dice) snap.qiAfter = this.qi;
    snap.dice = dice;
    this.setTurn('h');
    this.dice = dice;
    this.preview = null; this.hint = null;
    const board = this.boardFor('h');
    this.input = new MoveInput(board, dice);
    this.input.quick = prefs().quick;
    if (this.input.noMove) {
      this.draw({ dice, diceOwner: 'me' });
      this.prompt(`You rolled ${dice[0]}-${dice[1]}: no legal move.`);
      this.log(`You: ${dice[0]}-${dice[1]} — no move`, 'me');
      if (roll) roll.blocked = true;
      this.buttons([]);
      this.input = null;
      await sleep(1400);
      return this.compTurn(gen);
    }
    const eligible = autoEligible(board);
    if (eligible && (auto || (!manual && $('#p-auto').checked))) return this.autoMove(gen);
    this.analysisP = this.grading() ? this.coach().analyzeMoves(board, dice, this.opts('h', { plies: 2 })) : null;
    this.input.autoSelect();
    this.prompt(`You rolled ${dice[0]}-${dice[1]}.`);
    this.buttons([
      h('button', { id: 'p-undo-btn', onclick: () => {
        this.hint = null;
        if (this.input && this.input.steps.length) { this.input.undo(); this.redraw(); }
        else this.takeBack();
      } }, 'Undo'),
      this.redoButton(true),
      h('button', { class: 'primary', id: 'p-done', disabled: true, onclick: () => this.humanDone(gen) }, 'Done'),
      h('button', { onclick: () => this.showHint() }, 'Hint'),
      eligible ? h('button', { onclick: () => this.autoMove(gen) }, 'Auto') : null,
    ].filter(Boolean));
    this.redraw();
  }

  // Let GNUbg play the human's move (races and bear-offs).
  async autoMove(gen) {
    this.commit();
    this.setTurn('c');
    const board = this.boardFor('h'), dice = this.dice;
    this.input = null;
    this.buttons([]);
    this.prompt(`You rolled ${dice[0]}-${dice[1]} — auto-playing…`);
    this.draw({ dice, diceOwner: 'me' });
    const [moves] = await Promise.all([this.coach().analyzeMoves(board, dice, this.opts('h', { plies: 2 })), sleep(500)]);
    if (gen !== this.gen) return;
    const after = BG.applyNotation(board, moves[0].move);
    this.h = after.me; this.c = after.opp;
    this.lastMove = [];
    const ali = this.log(`You (auto): ${dice[0]}-${dice[1]} ${moves[0].move}`, 'me');
    this.makeReplayable(ali, { board, dice, steps: stepsFor(board, dice, moves[0].move), bestP: Promise.resolve(moves), text: () => moves[0].move });
    this.draw({ dice, diceOwner: 'me', usedDice: dice[0] === dice[1] ? [1, 1, 1, 1] : dice });
    if (BG.offCount(this.h) === 15) return this.endGame('h');
    await sleep(500);
    this.compTurn(gen);
  }

  click(t) {
    if (this.stopReplay()) { this.restoreView(); return; }
    if (!this.input) return;
    this.preview = null; this.hint = null;
    if (t.kind === 'dice') { this.input.swapOrder(); this.redraw(); return; }
    const n = this.input.steps.length;
    if (this.input.click(t)) {
      if (this.input.steps.length > n) this.input.undone = []; // a new move replaces what you undid
      this.redraw();
    }
  }

  redraw() {
    if (!this.input) return;
    if (this.preview) { this.draw({ board: this.preview, dice: this.dice, diceOwner: 'me' }); return; }
    const v = this.input.viewState();
    this.draw({ ...v, diceOwner: 'me', hint: this.hint });
    const d = $('#p-done'); if (d) d.disabled = !this.input.complete;
    const r = $('#p-redo'); if (r) r.disabled = !this.canRedo();
  }

  async showHint() {
    const board = this.boardFor('h');
    $('#p-hint').innerHTML = '<p class="small">Thinking…</p>';
    const moves = this.analysisP ? await this.analysisP : await this.coach().analyzeMoves(board, this.dice, this.opts('h', { plies: 2 }));
    if (!this.input) return;
    this.preview = null;
    const st = this.input.hintStep(moves[0].key);
    this.hint = st ? { from: st.from, to: st.to } : null;
    $('#p-hint').innerHTML = '';
    $('#p-hint').append(h('p', {}, h('b', {}, 'Best: '), moves[0].move, ' — the blue ring shows the first checker to move.'),
      movesTable(moves, { limit: 5, onPick: m => { this.hint = null; this.preview = BG.applyNotation(board, m.move); this.redraw(); } }),
      h('p', { class: 'small' }, 'Click a move to preview it; click the board to keep playing.'),
      explainBlock(() => checkerPrompt({ board, dice: this.dice, moves, cube: this.cubeFor('h'), match: this.matchFor('h') })));
    this.redraw();
  }

  async humanDone(gen) {
    if (!this.input || !this.input.complete) return;
    this.commit();
    const inp = this.input, dice = this.dice;
    this.input = null;
    this.h = inp.board.me; this.c = inp.board.opp;
    this.lastMove = [];
    $('#p-hint').innerHTML = '';
    const li = this.log(`You: ${dice[0]}-${dice[1]} ${BG.formatMove(inp.steps)}`, 'me');
    const rd = { board: inp.start, dice, steps: inp.steps, bestP: this.analysisP, text: () => rd.graded || BG.formatMove(inp.steps) };
    this.makeReplayable(li, rd);
    if (this.analysisP) {
      const yourKey = inp.resultKey, id = this.curId;
      this.track(this.analysisP.then(moves => {
        const y = moves.find(m => m.key === yourKey);
        if (!y) return;
        const loss = Math.max(0, moves[0].eq - y.eq), c = classify(loss);
        if (moves.length > 1) this.note('checker', loss, id); // forced moves don't count
        rd.graded = y.move;
        li.textContent = `You: ${dice[0]}-${dice[1]} ${y.move}` + (loss > 0.0005 ? ` — ${c.label} (−${loss.toFixed(3)}; best ${moves[0].move})` : ' ✓');
      }));
    }
    if (BG.offCount(this.h) === 15) return this.endGame('h');
    this.compTurn(gen);
  }

  async humanDouble(gen) {
    this.cubeCheck = null;
    this.buttons([]);
    const v = this.cube.value * 2;
    this.prompt(`${this.botLabel()} is considering your double…`);
    const board = this.boardFor('h');
    const [c, g] = await Promise.all([
      (this.takeBot = this.pickBot()).e.analyzeCube(board, this.opts('h', { plies: Math.max(1, this.level().cubePlies) })),
      this.grading() ? this.coach().analyzeCube(board, this.opts('h', { plies: 2 })) : null,
    ]);
    if (gen !== this.gen) return;
    if (g) {
      const dEq = Math.min(g.dt, g.dp), opt = Math.max(g.nd, dEq), loss = Math.max(0, opt - dEq);
      const cls = classify(loss);
      this.note('cube', loss);
      this.cubeVerdict(cls, loss > 0.0005 ? `Doubling was a mistake. ${this.coachName()}: ${g.proper}.` : `Good double. ${this.coachName()}: ${g.proper}.`, loss);
      this.log(`Your double — ${loss > 0.0005 ? `${cls.label} (−${loss.toFixed(3)})` : 'correct ✓'}. ${this.coachName()}: ${g.proper}.`, 'me');
    }
    const take = !c || c.shouldTake;
    if (!take) {
      this.log(`You double to ${v}. ${this.takeBot.name} passes.`, 'me');
      return this.endGame('h', this.cube.value);
    }
    this.cube = { value: v, owner: 'c' };
    this.log(`You double to ${v}. ${this.takeBot.name} takes.`, 'me');
    this.draw({});
    await sleep(700);
    this.humanMove(this.roll(), gen);
  }

  // ---------- resign ----------
  resignMenu() {
    if (this.turn !== 'h') return;
    this.stopReplay();
    const gen = this.gen;
    const saved = [...$('#p-buttons').children], savedPrompt = this.savedPrompt;
    const back = () => { if (gen !== this.gen) return; this.prompt(savedPrompt); this.buttons(saved); $('#p-resign').hidden = false; };
    const v = this.cube.value;
    $('#p-resign').hidden = true;
    this.prompt('Resign how much?');
    const opt = (n, label) => h('button', { onclick: () => this.resign(n, gen, back) }, `${label} (${n * v})`);
    this.buttons([opt(1, 'Single'), opt(2, 'Gammon'), opt(3, 'Backgammon'), h('button', { onclick: back }, 'Cancel')]);
  }

  async resign(n, gen, back) {
    this.buttons([]);
    this.prompt(`${this.botLabel()} is considering your resignation…`);
    // GNUbg accepts if the points offered are at least what it expects to win.
    // (Evaluated with the money-play engine: safe in any match state.)
    let accept = true, why = '';
    try {
      const c = await mainEngine.analyzeCube(this.boardFor('h'), { plies: 1, cube: { value: 1, owner: 'centre' } });
      if (c && c.probs) {
        const [w, wg, wbg, l, lg, lbg] = c.probs;
        const expect = (l - w) + (lg - wg) + (lbg - wbg); // GNUbg's expected points per cube value
        accept = n >= expect - 1e-6;
        if (!accept) why = n === 1 ? ' — it expects to win a gammon' : ' — it expects to win a backgammon';
      }
    } catch {}
    if (gen !== this.gen) return;
    if (!accept) {
      this.log(`You offered to resign ${['', 'a single game', 'a gammon', 'a backgammon'][n]}. ${this.botLabel()} declines${why}.`, 'me');
      return back();
    }
    this.commit();
    const kinds = ['', '', ' (gammon)', ' (backgammon)'];
    this.log(`You resign${kinds[n]}. ${this.botLabel()} accepts.`, 'me');
    this.endGame('c', n * this.cube.value, ' by resignation');
  }

  // Show a small verdict box for a cube decision.
  cubeVerdict(cls, text, loss) {
    const el = $('#p-hint');
    el.innerHTML = '';
    el.append(h('div', { class: 'verdict ' + cls.id }, h('b', {}, loss > 0.0005 ? cls.label : 'Correct'), text));
  }

  // ---------- computer ----------
  async compTurn(gen) {
    if (gen !== this.gen) return;
    this.inTurn = false;
    this.setTurn('c');
    this.draw({});
    if (await this.compConsidersResigning(gen)) return;
    if (gen !== this.gen) return;
    if (this.mayDouble('c')) {
      this.prompt(`${this.botLabel()} is thinking…`);
      const bot = this.pickBot();
      const c = await bot.e.analyzeCube(this.boardFor('c'), this.opts('c', { plies: this.level().cubePlies }));
      this.doublerName = bot.name;
      if (gen !== this.gen) return;
      if (c && c.shouldDouble) return this.compOffers(gen);
    }
    this.compMove(this.roll(), gen);
  }

  // GNUbg's own rule (play.c / getResignation): only in a race, and only when
  // resigning costs it nothing — no chance to win, and the gammon/backgammon
  // outcome is already certain. Returns true if it is waiting on your answer.
  async compConsidersResigning(gen) {
    const b = this.boardFor('c');
    if (!BG.isRace(b)) return false;
    let c;
    try { c = await mainEngine.analyzeCube(b, { plies: 0, cube: { value: 1, owner: 'centre' } }); } catch { return false; }
    if (gen !== this.gen || !c || !c.probs) return false;
    const [w, , , , lg, lbg] = c.probs, eps = 1e-3;
    if (w > eps) return false;
    let n = 0;
    if (lbg > 1 - eps) n = 3;
    else if (lbg < eps && lg > 1 - eps) n = 2;
    else if (lg < eps) n = 1;
    if (!n || n <= (this.resignDeclined || 0)) return false;
    const pts = n * this.cube.value;
    const what = ['', 'a single game', 'a gammon', 'a backgammon'][n];
    this.prompt(`${this.botLabel()} resigns ${what} (${pts} point${pts > 1 ? 's' : ''}). Accept?`);
    this.draw({ message: `${this.botLabel()} resigns` });
    this.buttons([
      h('button', { class: 'primary', onclick: () => {
        this.log(`${this.botLabel()} resigns ${what}. You accept.`);
        this.endGame('h', pts, ` (${this.botLabel()} resigned)`);
      } }, 'Accept'),
      h('button', { onclick: () => {
        this.resignDeclined = n;
        this.log(`${this.botLabel()} resigns ${what}. You decline and play on.`);
        this.compMove(this.roll(), gen);
      } }, 'Decline'),
    ]);
    return true;
  }

  compOffers(gen) {
    const v = this.cube.value * 2;
    // analysis for grading the take/pass, from GNUbg's (the doubler's) side
    const gradeP = this.grading() ? this.coach().analyzeCube(this.boardFor('c'), this.opts('c', { plies: 2 })) : null;
    let hinted = false;
    const id = this.curId;
    const grade = async took => {
      const g = gradeP && await gradeP;
      if (!g) return;
      if (hinted) {
        this.log(`Your ${took ? 'take' : 'pass'} (after a hint — not counted)`, 'me');
        return;
      }
      const best = Math.min(g.dt, g.dp), loss = Math.max(0, (took ? g.dt : g.dp) - best);
      const right = g.dt <= g.dp ? 'take' : 'pass';
      const cls = classify(loss);
      this.note('cube', loss, id);
      this.cubeVerdict(cls, loss > 0.0005
        ? `You should ${right}. You lost ${loss.toFixed(3)}. ${this.coachName()}: ${g.proper}.`
        : `${right[0].toUpperCase() + right.slice(1)} is right. ${this.coachName()}: ${g.proper}.`, loss);
      this.log(`Your ${took ? 'take' : 'pass'} — ${loss > 0.0005 ? `${cls.label} (−${loss.toFixed(3)}; should ${right})` : 'correct ✓'}`, 'me');
    };
    this.prompt(`${this.botLabel()} doubles to ${v}. Take or pass?`);
    this.draw({ message: `${this.botLabel()} doubles to ${v}` });
    this.buttons([
      h('button', { class: 'primary', onclick: async () => {
        this.commit();
        this.buttons([]);
        this.cube = { value: v, owner: 'h' };
        this.log(`${this.doublerName || this.botLabel()} doubles to ${v}. You take.`);
        await grade(true);
        this.draw({});
        await sleep(600);
        this.compMove(this.roll(), gen);
      } }, 'Take'),
      h('button', { onclick: async () => {
        this.commit();
        this.buttons([]);
        this.log(`${this.doublerName || this.botLabel()} doubles to ${v}. You pass.`);
        await grade(false);
        this.endGame('c', this.cube.value);
      } }, 'Pass'),
      h('button', { onclick: async () => {
        hinted = true;
        const box = $('#p-hint');
        box.innerHTML = '<p class="small">Thinking…</p>';
        const g = await (gradeP || this.coach().analyzeCube(this.boardFor('c'), this.opts('c', { plies: 2 })));
        if (!g) { box.innerHTML = ''; return; }
        const take = g.dt <= g.dp;
        const you = x => (x <= 0 ? '+' : '−') + Math.abs(x).toFixed(3);
        box.innerHTML = '';
        box.append(h('div', { class: 'verdict ' + (take ? 'best' : 'error') }, h('b', {}, `Hint: ${take ? 'Take' : 'Pass'}`), `${this.coachName()}: ${g.proper}.`),
          h('div', { class: 'kv' },
            h('span', {}, 'Your equity if you take'), h('span', {}, you(g.dt)),
            h('span', {}, 'Your equity if you pass'), h('span', {}, you(g.dp))),
          g.probs ? h('p', { class: 'probs' }, `Your chances: win ${(100 * g.probs[3]).toFixed(1)}%, ${this.botLabel()} wins a gammon ${(100 * g.probs[1]).toFixed(1)}%`) : null,
          h('p', { class: 'small' }, 'Equity per point of the current cube. Decisions made after a hint are not counted in your summary.'),
          explainBlock(() => cubePrompt({ board: this.boardFor('c'), cube: g, cubeState: this.cubeFor('c'), match: this.matchFor('c'), role: 'take' })));
      } }, 'Hint'),
      this.undoButton(),
      this.redoButton(),
    ].filter(Boolean));
  }

  async compMove(dice, gen, opening = false) {
    if (gen !== this.gen) return;
    this.buttons([]);
    this.prompt(`${this.botLabel()} rolled ${dice[0]}-${dice[1]}…`);
    this.draw({ dice, diceOwner: 'opp' });
    const lv = this.level();
    const board = this.boardFor('c');
    const bot = this.pickBot();
    const roll = this.noteRoll('c', dice, board, opening);
    let moves;
    try { [moves] = await Promise.all([bot.e.analyzeMoves(board, dice, this.opts('c', { plies: lv.plies })), sleep(700)]); }
    catch (e) { // e.g. Open Sage failed to download: fall back to GNUbg for this move
      bot.e = this.engine; bot.name = 'GNUbg';
      moves = await this.engine.analyzeMoves(board, dice, this.opts('c', { plies: lv.plies }));
    }
    if (gen !== this.gen) return;
    if (!moves.length) {
      this.log(`${bot.name}: ${dice[0]}-${dice[1]} — no move`);
      roll.blocked = true;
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
    this.log(`${bot.name}: ${dice[0]}-${dice[1]} ${pick.move}`);
    this.draw({ dice, diceOwner: 'opp' });
    if (BG.offCount(this.c) === 15) return this.endGame('c');
    await sleep(600);
    this.humanPreRoll(gen);
  }

  // ---------- end ----------
  endGame(winner, points, how = '') {
    this.gen++;
    this.setTurn(null);
    this.input = null;
    const w = winner === 'h' ? this.h : this.c, l = winner === 'h' ? this.c : this.h;
    let kind = '';
    if (points == null) {
      const t = BG.winType(w, l);
      kind = [, '', ' with a gammon', ' with a backgammon'][t];
      points = t * this.cube.value;
    }
    const pts = `${points} point${points > 1 ? 's' : ''}`;
    let msg = winner === 'h' ? `You win ${pts}${kind}${how}!` : `${this.botLabel()} wins ${pts}${kind}${how}.`;
    const s = loadStats();
    let next = 'Next game';
    const m = this.match;
    if (m) {
      m[winner] += points;
      if (m[winner] >= m.length) {
        m.over = true;
        s.matches = s.matches || { h: 0, c: 0 };
        if (!this.replaying) s.matches[winner]++;
        msg += winner === 'h' ? ` You win the match ${m.h}–${m.c}!` : ` ${this.botLabel()} wins the match ${m.c}–${m.h}.`;
        next = 'New match';
      } else {
        const atPoint = m.h === m.length - 1 || m.c === m.length - 1;
        m.crawfordGame = atPoint && !m.crawfordUsed;
        if (m.crawfordGame) m.crawfordUsed = true;
        msg += ` Score: you ${m.h}, ${this.botLabel()} ${m.c} (to ${m.length}).`;
      }
    } else {
      if (!this.replaying) { s.play.games++; s.play[winner] += points; }
      next = 'New game';
    }
    saveStats(s);
    this.drawScore();
    if (this.replaying) msg += ' (Replay — not added to your win/loss totals.)';
    this.log(msg);
    this.prompt(msg);
    // the dice of this game, in order, for "Replay with same dice"
    this.lastGame = this.gameStart && { ...this.gameStart,
      rolls: this.rollsOf(this.gameRolls).map(r => ({ dice: r.dice.slice(), opening: r.opening })) };
    this.draw({ message: m && m.over ? (winner === 'h' ? 'You win the match!' : `${this.botLabel()} wins the match`) : (winner === 'h' ? 'You win!' : `${this.botLabel()} wins`) });
    this.buttons([h('button', { class: 'primary', onclick: () => this.newGame() }, next),
      this.lastGame && this.lastGame.rolls.length ? h('button', { title: 'Play this game again from the start with the same rolls; moves are your own and the engine thinks afresh', onclick: () => this.replaySameDice() }, 'Replay with same dice') : null].filter(Boolean));
    this.showSummary(m && m.over);
  }

  async showSummary(matchOver) {
    const box = $('#p-hint');
    const keep = [...box.children]; // e.g. the last cube verdict
    box.innerHTML = '<p class="small">Adding up your game…</p>';
    await Promise.all(this.pendingGrades || []);
    box.innerHTML = '';
    box.append(...keep);
    const gameRolls = this.rollsOf(this.gameRolls), matchRolls = this.rollsOf(this.matchRolls);
    const oneGameMatch = matchOver && matchRolls.length === gameRolls.length;
    const them = this.botLabel();
    const gameDecisions = this.decsOf(this.gameDecisions), matchDecisions = this.decsOf(this.matchDecisions);
    if (!this.grading() && !gameDecisions.length) {
      box.append(summaryCard('Game summary', []));
      box.append(rollStatsCard(oneGameMatch ? 'Dice — match' : 'Dice — this game', gameRolls, them));
      if (matchOver && !oneGameMatch) box.append(rollStatsCard(`Dice — ${this.match.length}-point match`, matchRolls, them));
      return;
    }
    if (this.takebacks) box.append(h('p', { class: 'small' }, `You took back ${this.takebacks} move${this.takebacks > 1 ? 's' : ''} this game; taken-back moves aren't counted.`));
    box.append(summaryCard(oneGameMatch ? `Match summary (${this.match.length}-point match)` : 'Game summary', gameDecisions));
    box.append(rollStatsCard(oneGameMatch ? 'Dice — match' : 'Dice — this game', gameRolls, them));
    if (matchOver && !oneGameMatch) {
      box.append(summaryCard(`Match summary (${this.match.length}-point match)`, matchDecisions));
      box.append(rollStatsCard(`Dice — ${this.match.length}-point match`, matchRolls, them));
    }
    // keep a short history for the Stats page
    const list = matchOver ? matchDecisions : gameDecisions;
    if (list.length) {
      const s = loadStats();
      const loss = list.reduce((a, d) => a + d.loss, 0);
      s.playHistory = s.playHistory || [];
      s.playHistory.unshift({ t: Date.now(), kind: (this.replaying ? 'replay: ' : '') + (matchOver ? `${this.match.length}-pt match` : (this.match ? 'match game' : 'money game')),
        n: list.length, loss: +loss.toFixed(4), rating: gnubgRating(loss / list.length) });
      if (s.playHistory.length > 100) s.playHistory.length = 100;
      saveStats(s);
    }
  }

  drawScore() {
    const el = $('#p-score');
    el.innerHTML = '';
    const m = this.match;
    if (m && !m.over) {
      el.append(h('span', {}, `Match to ${m.length}`), h('span', {}, `You ${m.h}`), h('span', {}, `${this.botLabel()} ${m.c}`));
      if (m.crawfordGame) el.append(h('span', { class: 'small' }, 'Crawford game'));
      return;
    }
    const s = loadStats();
    const want = +$('#p-match').value;
    if (want) {
      const ms = s.matches || { h: 0, c: 0 };
      el.append(h('span', {}, `Matches: you ${ms.h}`), h('span', {}, `${this.botLabel()} ${ms.c}`),
        h('button', { class: 'link', onclick: () => { const t = loadStats(); t.matches = { h: 0, c: 0 }; saveStats(t); this.drawScore(); } }, 'reset'));
    } else {
      el.append(h('span', {}, `You ${s.play.h}`), h('span', {}, `${this.botLabel()} ${s.play.c}`), h('span', { class: 'small' }, `${s.play.games} games`),
        h('button', { class: 'link', onclick: () => { const t = loadStats(); t.play = { h: 0, c: 0, games: 0 }; saveStats(t); this.drawScore(); } }, 'reset'));
    }
  }

  cubeView() {
    return this.cubeOn() ? { value: this.cube.value, owner: this.cube.owner === 'h' ? 'me' : this.cube.owner === 'c' ? 'opp' : 'centre' } : null;
  }

  draw(extra) {
    this.stopReplay();
    this.lastExtra = extra;
    this.view.render({ board: { me: this.h, opp: this.c }, cube: this.cubeView(), lastMove: this.lastMove, ...extra });
  }

  // ---------- replay from the log ----------
  makeReplayable(li, data) {
    li.classList.add('replayable');
    li.title = 'Tap to replay your move and the engine\'s best move';
    li.addEventListener('click', () => this.startReplay(li, data));
  }

  async startReplay(li, data) {
    this.stopReplay();
    li.classList.add('replaying');
    this.replayLi = li;
    let best = null;
    try {
      const moves = data.bestP ? await data.bestP : await this.coach().analyzeMoves(data.board, data.dice, this.opts('h', { plies: 2 }));
      if (moves && moves.length) best = { steps: stepsFor(data.board, data.dice, moves[0].move), text: moves[0].move };
    } catch {}
    if (this.replayLi !== li) return;
    const yourText = data.text();
    this.prompt('Replaying — tap the board to go back to the game.');
    this.replay.start({ board: data.board, dice: data.dice, yours: { steps: data.steps, text: yourText }, best });
  }

  stopReplay() {
    if (this.replayLi) {
      this.replayLi.classList.remove('replaying');
      this.replayLi = null;
      this.replay.stop();
      if (this.savedPrompt != null) { $('#p-prompt').textContent = this.savedPrompt; }
      return true;
    }
    return false;
  }

  restoreView() {
    if (this.input) this.redraw();
    else this.view.render({ board: { me: this.h, opp: this.c }, cube: this.cubeView(), lastMove: this.lastMove, ...(this.lastExtra || {}) });
  }

  prompt(t) {
    if (!t.startsWith('Replaying')) this.savedPrompt = t;
    $('#p-prompt').textContent = t;
  }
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
