// board.js — SVG backgammon board.
// Always drawn from the bottom player's view ("me"): my home board bottom-right,
// moving counter-clockwise, bear off to the right-hand tray.
const NS = 'http://www.w3.org/2000/svg';
const W = 760, H = 560;
const FX = 16, FY = 16;            // frame thickness
const PW = 48;                      // point width
const LQ = FX;                      // left quadrant x
const BARX = LQ + 6 * PW;           // bar x
const BARW = 48;
const RQ = BARX + BARW;             // right quadrant x
const TRAYX = RQ + 6 * PW + 10;     // bear-off tray x
const TRAYW = W - TRAYX - FX;
const TOP = FY, BOT = H - FY;
const PL = 215;                     // point length
const R = 22;                       // checker radius

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

// my point index (0..23) -> { x center, top: bool }
function pointGeom(i) {
  let col, top;
  if (i < 12) { col = 11 - i; top = false; } else { col = i - 12; top = true; }
  const x = (col < 6 ? LQ + col * PW : RQ + (col - 6) * PW) + PW / 2;
  return { x, top };
}

const PIPS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };

export class BoardView {
  constructor(container, opts = {}) {
    this.opts = opts;
    this.svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bg-board', role: 'img', 'aria-label': 'Backgammon board' });
    container.appendChild(this.svg);
    this.svg.addEventListener('contextmenu', e => e.preventDefault());
  }

  // state: { board:{me,opp}, dice:[a,b]|null, usedDice:[...], diceOwner:'me'|'opp',
  //          cube:{value, owner}, selected, sources:Set, dests:Set, lastMove:[{from,to}],
  //          showPips, flipNumbers, message }
  render(state) {
    const s = this.svg;
    while (s.firstChild) s.removeChild(s.firstChild);
    const b = state.board;

    // frame & felt
    el('rect', { x: 0, y: 0, width: W, height: H, rx: 14, class: 'frame' }, s);
    el('rect', { x: LQ, y: TOP, width: 6 * PW, height: BOT - TOP, class: 'felt' }, s);
    el('rect', { x: RQ, y: TOP, width: 6 * PW, height: BOT - TOP, class: 'felt' }, s);
    el('rect', { x: BARX, y: TOP, width: BARW, height: BOT - TOP, class: 'bar' }, s);
    el('rect', { x: TRAYX, y: TOP, width: TRAYW, height: BOT - TOP, rx: 6, class: 'tray' }, s);
    el('line', { x1: TRAYX + 6, x2: TRAYX + TRAYW - 6, y1: H / 2, y2: H / 2, class: 'tray-line' }, s);

    // points
    for (let i = 0; i < 24; i++) {
      const { x, top } = pointGeom(i);
      const y0 = top ? TOP : BOT, y1 = top ? TOP + PL : BOT - PL;
      const dark = (i % 2 === 0);
      el('polygon', { points: `${x - PW / 2 + 1},${y0} ${x + PW / 2 - 1},${y0} ${x},${y1}`,
        class: 'pt ' + (dark ? 'pt-a' : 'pt-b') + (state.dests?.has(i) ? ' pt-dest' : '') }, s);
      const num = state.flipNumbers ? 24 - i : i + 1;
      el('text', { x, y: top ? TOP - 4 : BOT + 12, class: 'pt-num' }, s).textContent = num;
    }

    // last-move markers
    for (const m of state.lastMove || []) {
      if (m.to >= 0) {
        const { x, top } = pointGeom(m.to);
        el('circle', { cx: x, cy: top ? TOP + PL + 10 : BOT - PL - 10, r: 4, class: 'last-mark' }, s);
      }
    }

    // checkers on points
    for (let i = 0; i < 24; i++) {
      const mine = b.me[i], theirs = b.opp[23 - i];
      const n = mine || theirs;
      if (!n) continue;
      this.stack(pointGeom(i), n, mine ? 'me' : 'opp', i, mine ? (state.tint?.[i] || 0) : (state.tintOpp?.[23 - i] || 0));
    }

    // bar: my checkers lower half, opponent's upper half
    this.barStack(b.me[24], 'me', state.tint?.[24] || 0);
    this.barStack(b.opp[24], 'opp', state.tintOpp?.[24] || 0);

    // borne off
    this.tray(15 - sum(b.me), 'me');
    this.tray(15 - sum(b.opp), 'opp');

    // dice
    if (state.dice) {
      const cx = state.diceOwner === 'opp' ? LQ + 3 * PW : RQ + 3 * PW;
      const used = (state.usedDice || []).slice();
      const dbl = state.dice[0] === state.dice[1];
      const dice = dbl ? [state.dice[0], state.dice[0], state.dice[0], state.dice[0]] : state.dice;
      const gap = dbl ? 50 : 60;
      dice.forEach((d, k) => {
        let isUsed;
        if (dbl) isUsed = k < used.length;
        else { const ui = used.indexOf(d); isUsed = ui >= 0; if (isUsed) used.splice(ui, 1); }
        const x = cx + (k - (dice.length - 1) / 2) * gap;
        this.die(x, H / 2, d, isUsed, state.diceOwner === 'opp');
      });
    }

    // cube
    if (state.cube) {
      const v = state.cube.value || 1;
      const cy = state.cube.owner === 'me' ? BOT - 30 : state.cube.owner === 'opp' ? TOP + 30 : H / 2;
      const cx = TRAYX + TRAYW / 2;
      const g = el('g', { class: 'cube' }, s);
      el('rect', { x: cx - 18, y: cy - 18, width: 36, height: 36, rx: 6 }, g);
      el('text', { x: cx, y: cy + 7 }, g).textContent = v === 1 ? 64 : v;
    }

    // pip counts
    if (state.showPips !== false) {
      el('text', { x: TRAYX + TRAYW / 2, y: H / 2 + 46, class: 'pips' }, s).textContent = pips(b.me);
      el('text', { x: TRAYX + TRAYW / 2, y: H / 2 - 34, class: 'pips' }, s).textContent = pips(b.opp);
    }

    // movable checkers: ring on the top checker; selected: brighter ring
    for (const src of state.sources || []) {
      const p = this.topSpot(b, src);
      if (p) el('circle', { cx: p.x, cy: p.y, r: R + 1, class: 'ring ' + (state.selected === src ? 'ring-sel' : 'ring-src') }, s);
    }
    if (state.selected != null && state.selected >= 0 && !(state.sources || new Set()).has(state.selected)) {
      const p = this.topSpot(b, state.selected);
      if (p) el('circle', { cx: p.x, cy: p.y, r: R + 1, class: 'ring ring-sel' }, s);
    }
    // hint: pulsing ring on the checker to move and a dashed target
    if (state.hint) {
      const p = this.topSpot(b, state.hint.from);
      if (p) el('circle', { cx: p.x, cy: p.y, r: R + 2, class: 'ring ring-hint' }, s);
      const t = this.landingSpot(b, state.hint.to);
      if (t) el('circle', { cx: t.x, cy: t.y, r: R - 1, class: 'hint-target' }, s);
    }

    if (state.banner) {
      const g = el('g', { class: 'banner ' + (state.banner.kind || '') }, s);
      const qx = state.diceOwner === 'opp' ? RQ : LQ; // keep clear of the dice
      el('rect', { x: qx + 10, y: H / 2 - 22, width: 6 * PW - 20, height: 44, rx: 10 }, g);
      el('text', { x: qx + 3 * PW, y: H / 2 + 7 }, g).textContent = state.banner.text;
    }

    if (state.message) {
      const g = el('g', { class: 'board-msg' }, s);
      const t = el('text', { x: LQ + 3 * PW, y: H / 2 + 6 }, g);
      t.textContent = state.message;
    }

    // click targets (on top)
    const click = (target, e) => this.opts.onClick && this.opts.onClick(target, e);
    for (let i = 0; i < 24; i++) {
      const { x, top } = pointGeom(i);
      const r = el('rect', { x: x - PW / 2, y: top ? TOP : H / 2, width: PW, height: H / 2 - TOP,
        class: 'hit' }, s);
      r.addEventListener('click', e => click({ kind: 'point', index: i }, e));
      r.addEventListener('contextmenu', e => click({ kind: 'point', index: i, alt: true }, e));
    }
    const barMe = el('rect', { x: BARX, y: H / 2, width: BARW, height: H / 2 - TOP,
      class: 'hit' }, s);
    barMe.addEventListener('click', e => click({ kind: 'bar', side: 'me' }, e));
    barMe.addEventListener('contextmenu', e => click({ kind: 'bar', side: 'me', alt: true }, e));
    const barOpp = el('rect', { x: BARX, y: TOP, width: BARW, height: H / 2 - TOP, class: 'hit' }, s);
    barOpp.addEventListener('click', e => click({ kind: 'bar', side: 'opp' }, e));
    barOpp.addEventListener('contextmenu', e => click({ kind: 'bar', side: 'opp', alt: true }, e));
    const off = el('rect', { x: TRAYX, y: H / 2, width: TRAYW, height: H / 2 - TOP,
      class: 'hit' + (state.dests?.has(-1) ? ' hit-off' : '') }, s);
    off.addEventListener('click', e => click({ kind: 'off' }, e));
    const cubeHit = el('rect', { x: TRAYX, y: H / 2 - 30, width: TRAYW, height: 60, class: 'hit' }, s);
    cubeHit.addEventListener('click', e => click({ kind: 'cube' }, e));
    const diceHit = el('rect', { x: RQ, y: H / 2 - 30, width: 6 * PW, height: 60, class: 'hit' }, s);
    diceHit.addEventListener('click', e => click({ kind: 'dice' }, e));
  }

  // center of my top checker at index (0..23 point, 24 bar)
  topSpot(b, i) {
    const n = b.me[i];
    if (!n) return null;
    if (i === 24) return { x: BARX + BARW / 2, y: H / 2 + R + 30 };
    const { x, top } = pointGeom(i);
    const k = Math.min(n, 5) - 1;
    return { x, y: top ? TOP + R + 1 + k * 2 * R : BOT - R - 1 - k * 2 * R };
  }

  // where a checker of mine would land on index i (-1 = off tray)
  landingSpot(b, i) {
    if (i === -1) return { x: TRAYX + TRAYW / 2, y: H / 2 + 100 };
    const { x, top } = pointGeom(i);
    const k = Math.min(b.me[i], 4);
    return { x, y: top ? TOP + R + 1 + k * 2 * R : BOT - R - 1 - k * 2 * R };
  }

  // Same as topSpot / landingSpot, for either side. For 'opp', i is the
  // opponent's own index (0 = their ace point, 24 = their bar, -1 = off).
  topSpotSide(b, side, i) {
    if (side === 'me') return this.topSpot(b, i);
    const n = b.opp[i];
    if (!n) return null;
    if (i === 24) return { x: BARX + BARW / 2, y: H / 2 - R - 30 };
    const { x, top } = pointGeom(23 - i);
    const k = Math.min(n, 5) - 1;
    return { x, y: top ? TOP + R + 1 + k * 2 * R : BOT - R - 1 - k * 2 * R };
  }
  landingSpotSide(b, side, i) {
    if (side === 'me') return this.landingSpot(b, i);
    if (i === -1) return { x: TRAYX + TRAYW / 2, y: H / 2 - 100 };
    const { x, top } = pointGeom(23 - i);
    const k = Math.min(b.opp[i], 4);
    return { x, y: top ? TOP + R + 1 + k * 2 * R : BOT - R - 1 - k * 2 * R };
  }

  stack({ x, top }, n, who, idx, tint = 0) {
    const shown = Math.min(n, 5);
    for (let k = 0; k < shown; k++) {
      const cy = top ? TOP + R + 1 + k * (2 * R) : BOT - R - 1 - k * (2 * R);
      this.checker(x, cy, who, k >= shown - tint);
    }
    if (n > 5) {
      const cy = top ? TOP + R + 1 + 4 * 2 * R : BOT - R - 1 - 4 * 2 * R;
      el('text', { x, y: cy + 6, class: 'count ' + who }, this.svg).textContent = n;
    }
  }

  barStack(n, who, tint = 0) {
    if (!n) return;
    const x = BARX + BARW / 2;
    const shown = Math.min(n, 4);
    for (let k = 0; k < shown; k++) {
      const cy = who === 'me' ? H / 2 + R + 30 + k * 2 * R : H / 2 - R - 30 - k * 2 * R;
      this.checker(x, cy, who, k < tint);
    }
    if (n > 1) {
      const cy = who === 'me' ? H / 2 + R + 30 : H / 2 - R - 30;
      el('text', { x, y: cy + 6, class: 'count ' + who }, this.svg).textContent = n;
    }
  }

  tray(n, who) {
    if (!n) return;
    const x = TRAYX + 8, w = TRAYW - 16, h = 7;
    for (let k = 0; k < n; k++) {
      const y = who === 'me' ? BOT - 54 - (k + 1) * (h + 1) : TOP + 54 + k * (h + 1);
      el('rect', { x, y, width: w, height: h, rx: 2, class: 'off ' + who }, this.svg);
    }
  }

  checker(cx, cy, who, best = false) {
    const g = el('g', { class: 'chk-g' }, this.svg);
    el('circle', { cx, cy, r: R - 1, class: 'chk ' + who + (best ? ' best' : '') }, g);
    el('circle', { cx, cy, r: R - 8, class: 'chk-ring ' + who + (best ? ' best' : '') }, g);
    return g;
  }

  // A checker drawn on top of the board, moved by the replay animation.
  floating(best, who = 'me') {
    const g = el('g', { class: 'floating' }, this.svg);
    const c1 = el('circle', { r: R - 1, class: `chk ${who}` + (best ? ' best' : '') }, g);
    const c2 = el('circle', { r: R - 8, class: `chk-ring ${who}` + (best ? ' best' : '') }, g);
    return { move: (x, y) => { for (const c of [c1, c2]) { c.setAttribute('cx', x); c.setAttribute('cy', y); } }, remove: () => g.remove() };
  }

  die(cx, cy, v, used, dark) {
    const g = el('g', { class: 'die' + (used ? ' used' : '') + (dark ? ' dark' : '') }, this.svg);
    el('rect', { x: cx - 22, y: cy - 22, width: 44, height: 44, rx: 8 }, g);
    for (const [dx, dy] of PIPS[v]) el('circle', { cx: cx + dx * 11, cy: cy + dy * 11, r: 4.2 }, g);
  }
}

function sum(a) { return a.reduce((s, n) => s + n, 0); }
function pips(side) {
  let p = 0;
  for (let i = 0; i < 24; i++) p += (i + 1) * side[i];
  return p + 25 * side[24];
}
