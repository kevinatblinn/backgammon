// input.js — interactive move entry against the full set of legal sequences.
import { legalSequences, applyStep, key } from './bg.js';

const same = (a, b) => a.from === b.from && a.to === b.to && a.die === b.die;

export class MoveInput {
  constructor(board, dice) {
    this.start = board;
    this.dice = dice;
    this.seqs = legalSequences(board, dice[0], dice[1]);
    this.maxLen = this.seqs.length ? this.seqs[0].steps.length : 0;
    this.steps = [];
    this.board = board;
    this.selected = null;
  }

  get noMove() { return this.maxLen === 0; }
  get complete() { return this.steps.length === this.maxLen; }
  get usedDice() { return this.steps.map(s => s.die); }
  get resultKey() { return key(this.board); }

  compatible() {
    const n = this.steps.length;
    return this.seqs.filter(s => {
      for (let k = 0; k < n; k++) if (!same(s.steps[k], this.steps[k])) return false;
      return true;
    });
  }

  // Map destination -> list of steps (one checker, possibly several hops).
  destsFor(src) {
    const n = this.steps.length;
    const map = new Map();
    for (const s of this.compatible()) {
      if (s.steps[n]?.from !== src) continue;
      let chain = [];
      for (let k = n; k < s.steps.length; k++) {
        const st = s.steps[k];
        if (k > n && st.from !== chain[chain.length - 1].to) break;
        chain = chain.concat([st]);
        const to = st.to;
        if (!map.has(to) || map.get(to).length > chain.length) map.set(to, chain);
        if (to < 0) break;
      }
    }
    return map;
  }

  sources() {
    const n = this.steps.length;
    return new Set(this.compatible().map(s => s.steps[n]?.from).filter(x => x !== undefined));
  }

  // Handles a board click. Returns true if state changed.
  click(target) {
    if (this.complete) return false;
    let idx = null;
    if (target.kind === 'point') idx = target.index;
    else if (target.kind === 'bar' && target.side === 'me') idx = 24;
    else if (target.kind === 'off') idx = -1;
    if (idx === null) return false;

    const srcs = this.sources();
    if (this.selected !== null) {
      const dests = this.destsFor(this.selected);
      if (dests.has(idx)) {
        for (const st of dests.get(idx)) { this.steps.push(st); this.board = applyStep(this.board, st); }
        this.selected = null;
        this.autoSelect();
        return true;
      }
      if (idx === this.selected) { this.selected = null; return true; }
    }
    if (srcs.has(idx)) {
      this.selected = idx;
      // single destination with one die only? move straight away for speed
      return true;
    }
    return false;
  }

  // If the only legal source is the bar (or only one source), preselect it.
  autoSelect() {
    if (this.complete) return;
    const srcs = this.sources();
    if (srcs.size === 1) this.selected = [...srcs][0];
  }

  undo() {
    if (!this.steps.length) return false;
    this.steps.pop();
    this.board = this.start;
    for (const st of this.steps) this.board = applyStep(this.board, st);
    this.selected = null;
    return true;
  }

  // Next step toward the move whose result has `targetKey`. Resets the
  // partial move first if what's been played can't reach it.
  hintStep(targetKey) {
    const find = () => {
      const n = this.steps.length;
      const s = this.compatible().find(q => key(q.board) === targetKey);
      return s ? (s.steps[n] || null) : null;
    };
    let st = find();
    if (!st && this.steps.length && !(this.complete && this.resultKey === targetKey)) { this.reset(); st = find(); }
    if (st) this.selected = st.from;
    return st;
  }

  reset() { this.steps = []; this.board = this.start; this.selected = null; }

  viewState() {
    return {
      board: this.board,
      sources: this.complete ? new Set() : this.sources(),
      dests: this.selected !== null ? new Set(this.destsFor(this.selected).keys()) : new Set(),
      selected: this.selected,
      usedDice: this.usedDice,
    };
  }
}
