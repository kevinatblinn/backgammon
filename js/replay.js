// replay.js — loops "move played" then "best move" on a board until stopped.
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

  stop() { this.token++; this.running = false; }

  // spec: { board (from the mover's view), dice, yours: {steps, text, label?},
  //         best: {steps, text} | null, side: 'me' | 'opp' (where the mover sits on screen) }
  async start(spec) {
    const tok = ++this.token;
    this.running = true;
    const side = spec.side || 'me';
    const same = !spec.best || BG.key(this.result(spec.board, spec.yours.steps)) === BG.key(this.result(spec.board, spec.best.steps));
    const alive = () => tok === this.token;
    const who = spec.yours.label || 'You';
    while (alive()) {
      await this.play(spec, side, spec.yours.steps, false, same ? `${who}: ${spec.yours.text} ✓ best` : `${who}: ${spec.yours.text}`, alive);
      if (!alive()) break;
      await sleep(1300);
      if (!same && alive()) {
        await this.play(spec, side, spec.best.steps, true, `${spec.best.label || 'Best'}: ${spec.best.text}`, alive);
        if (!alive()) break;
        await sleep(1600);
      }
    }
  }

  // Animate one move once (no loop). Resolves true if it finished, false if stopped.
  async once(spec) {
    const tok = ++this.token;
    this.running = true;
    const alive = () => tok === this.token;
    await this.play(spec, spec.side || 'me', spec.yours.steps, false, `${spec.yours.label || 'You'}: ${spec.yours.text}`, alive);
    if (alive()) this.running = false;
    return alive();
  }

  result(board, steps) { let b = board; for (const st of steps) b = BG.applyStep(b, st); return b; }

  async play(spec, side, steps, best, label, alive) {
    let b = spec.board; // mover's view
    const toView = x => (side === 'me' ? x : BG.swap(x));
    const tint = {};
    const banner = { text: label, kind: best ? 'best' : '' };
    const frame = (board, usedDice) => this.view.render({
      ...this.extra(), board: toView(board), dice: spec.dice, usedDice, diceOwner: side,
      tint: best && side === 'me' ? tint : null, tintOpp: best && side === 'opp' ? tint : null, banner,
    });
    frame(b, []);
    await sleep(700);
    const used = [];
    for (const st of steps) {
      if (!alive()) return;
      const from = this.view.topSpotSide(toView(b), side, st.from);
      const to = this.view.landingSpotSide(toView(b), side, st.to);
      const lifted = BG.clone(b); lifted.me[st.from]--;
      if (best && tint[st.from]) tint[st.from]--;
      frame(lifted, used);
      const f = this.view.floating(best, side);
      const t0 = performance.now(), dur = 420;
      await new Promise(res => {
        const tick = now => {
          if (!alive()) { f.remove(); return res(); }
          const k = Math.min(1, (now - t0) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          if (from && to) f.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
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
