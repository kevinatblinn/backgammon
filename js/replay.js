// replay.js — loops "your move" then "best move" on a board until stopped.
import * as BG from './bg.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Steps for a move given in GNUbg notation (one legal ordering of it).
export function stepsFor(board, dice, notation) {
  const k = BG.key(BG.applyNotation(board, notation));
  const seq = BG.legalSequences(board, dice[0], dice[1]).find(s => BG.key(s.board) === k);
  return seq ? seq.steps : [];
}

export class Replay {
  constructor(view, extraState = () => ({})) {
    this.view = view;
    this.extra = extraState;
    this.token = 0;
  }

  get active() { return this.token > 0 && this.running; }

  stop() { this.token++; this.running = false; }

  // spec: { board, dice, yours: {steps, text}, best: {steps, text} | null }
  async start(spec) {
    const tok = ++this.token;
    this.running = true;
    const same = !spec.best || BG.key(this.result(spec.board, spec.yours.steps)) === BG.key(this.result(spec.board, spec.best.steps));
    const alive = () => tok === this.token;
    while (alive()) {
      await this.play(spec, spec.yours.steps, false, same ? `Your move: ${spec.yours.text} ✓ best` : `You: ${spec.yours.text}`, alive);
      if (!alive()) break;
      await sleep(1300);
      if (!same && alive()) {
        await this.play(spec, spec.best.steps, true, `Best: ${spec.best.text}`, alive);
        if (!alive()) break;
        await sleep(1600);
      }
    }
  }

  result(board, steps) { let b = board; for (const st of steps) b = BG.applyStep(b, st); return b; }

  async play(spec, steps, best, label, alive) {
    let b = spec.board;
    const tint = {};
    const banner = { text: label, kind: best ? 'best' : '' };
    const frame = (board, usedDice) => this.view.render({ ...this.extra(), board, dice: spec.dice, usedDice, diceOwner: 'me', tint: best ? tint : null, banner });
    frame(b, []);
    await sleep(700);
    const used = [];
    for (const st of steps) {
      if (!alive()) return;
      const from = this.view.topSpot(b, st.from);
      const to = this.view.landingSpot(b, st.to);
      // board with the moving checker lifted off its point
      const lifted = BG.clone(b); lifted.me[st.from]--;
      if (best && tint[st.from]) tint[st.from]--;
      frame(lifted, used);
      const f = this.view.floating(best);
      const t0 = performance.now(), dur = 420;
      await new Promise(res => {
        const tick = now => {
          if (!alive()) { f.remove(); return res(); }
          const k = Math.min(1, (now - t0) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          f.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
          k < 1 ? requestAnimationFrame(tick) : res();
        };
        requestAnimationFrame(tick);
      });
      f.remove();
      b = BG.applyStep(b, st);
      if (best && st.to >= 0) tint[st.to] = (tint[st.to] || 0) + 1;
      used.push(st.die);
      frame(b, used);
      await sleep(220);
    }
  }
}
