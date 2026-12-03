// analyze.js — position editor + engine analysis.
import * as BG from './bg.js';
import { analyzeMoves, analyzeCube, analysisName } from './engines.js';
import { BoardView } from './board.js';
import { $, h, movesTable, cubeTable } from './ui.js';
import { explainBlock, checkerPrompt, cubePrompt } from './explain.js';

export class Analyzer {
  constructor(onPlayFrom) {
    this.board = BG.startBoard();
    this.tool = 'me';
    this.preview = null;
    this.onPlayFrom = onPlayFrom;
    this.view = new BoardView($('#analyze-board'), { onClick: t => this.click(t) });

    $('#a-tool').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      this.tool = b.dataset.tool;
      $('#a-tool').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    });
    $('#a-start').onclick = () => this.set(BG.startBoard());
    $('#a-clear').onclick = () => this.set({ me: BG.emptySide(), opp: BG.emptySide() });
    $('#a-swap').onclick = () => this.set(BG.swap(this.board));
    ['#a-d1', '#a-d2', '#a-cube'].forEach(s => $(s).addEventListener('change', () => { this.clearResult(); this.draw(); }));
    $('#a-load').onclick = () => this.loadId($('#a-id').value);
    $('#a-id').addEventListener('keydown', e => { if (e.key === 'Enter') this.loadId(e.target.value); });
    $('#a-copy').onclick = () => navigator.clipboard?.writeText(BG.positionId(this.board));
    $('#a-go').onclick = () => this.analyze();
    $('#a-play').onclick = () => this.onPlayFrom(BG.clone(this.board), this.dice(), this.cube());
    this.draw();
  }

  dice() {
    const a = +$('#a-d1').value, b = +$('#a-d2').value;
    return a && b ? [a, b] : null;
  }
  cube() {
    const [v, o] = $('#a-cube').value.split(':');
    return { value: +v, owner: o };
  }

  load(board, dice, cube) {
    this.board = BG.clone(board);
    $('#a-d1').value = dice ? dice[0] : '';
    $('#a-d2').value = dice ? dice[1] : '';
    if (cube) $('#a-cube').value = `${cube.value}:${cube.value === 1 ? 'centre' : cube.owner}`;
    this.clearResult();
    this.draw();
  }

  set(b) { this.board = b; this.clearResult(); this.draw(); }

  loadId(text) {
    text = text.trim();
    try {
      if (/^XGID=|^[-a-oA-O]{26}:/.test(text)) {
        const r = BG.fromXgid(text);
        this.load(r.board, r.dice);
      } else {
        const id = text.split(':')[0];
        this.load(BG.fromPositionId(id), this.dice());
      }
    } catch (e) { alert(e.message); }
  }

  click(t) {
    const b = BG.clone(this.board);
    const remove = t.alt || this.tool === 'erase';
    const side = this.tool === 'opp' ? 'opp' : 'me';
    if (t.kind === 'point') {
      const i = t.index;
      if (remove) {
        if (b.me[i]) b.me[i]--; else if (b.opp[23 - i]) b.opp[23 - i]--;
      } else if (side === 'me') {
        if (b.opp[23 - i]) b.opp[23 - i] = 0;
        if (BG.count(b.me) < 15) b.me[i]++;
      } else {
        if (b.me[i]) b.me[i] = 0;
        if (BG.count(b.opp) < 15) b.opp[23 - i]++;
      }
    } else if (t.kind === 'bar') {
      const s = t.side;
      if (remove) { if (b[s][24]) b[s][24]--; }
      else if (BG.count(b[s]) < 15) b[s][24]++;
    } else return;
    this.set(b);
  }

  clearResult() { this.preview = null; $('#a-result').innerHTML = ''; }

  draw() {
    const cube = this.cube();
    this.view.render({ board: this.preview || this.board, dice: this.dice(), cube });
    $('#a-left').textContent = `you ${15 - BG.count(this.board.me)} off, opponent ${15 - BG.count(this.board.opp)} off`;
    $('#a-curid').textContent = BG.positionId(this.board);
  }

  async analyze() {
    const res = $('#a-result');
    if (BG.gameOver(this.board)) { res.textContent = 'The game is over in this position.'; return; }
    const dice = this.dice(), cube = this.cube(), plies = +$('#a-ply').value;
    res.innerHTML = '<p class="small">Thinking…</p>';
    if (dice) {
      const moves = await analyzeMoves(this.board, dice, { plies, cube });
      res.innerHTML = '';
      if (!moves.length) { res.textContent = 'No legal move with this roll.'; return; }
      res.append(
        h('p', {}, h('b', {}, `Best ${dice[0]}-${dice[1]}: `), moves[0].move),
        movesTable(moves, { limit: 20, onPick: m => { this.preview = BG.applyNotation(this.board, m.move); this.draw(); } }),
        explainBlock(() => checkerPrompt({ board: this.board, dice, moves, cube })),
        h('div', { class: 'buttons' }, h('button', { onclick: () => { this.preview = null; this.draw(); } }, 'Back to position')));
    } else {
      const c = await analyzeCube(this.board, { plies, cube });
      res.innerHTML = '';
      if (!c) { res.textContent = 'You cannot double: your opponent owns the cube. Pick dice to analyze a move.'; return; }
      res.append(cubeTable(c, 'You are on roll and deciding whether to double.'),
        explainBlock(() => cubePrompt({ board: this.board, cube: c, cubeState: cube, role: 'double' })));
    }
  }
}
