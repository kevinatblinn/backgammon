// main.js — tabs, engine status, stats page.
import { engineReady } from './engine.js';
import { Trainer } from './trainer.js';
import { Analyzer } from './analyze.js';
import { Play } from './play.js';
import { Review } from './review.js';
import { Watch } from './watch.js';
import { sageEngine, onSageStatus } from './sage.js';
import { $, h, loadStats, resetStats, classify, prefs, setPref } from './ui.js';
import { aiSettingsCard } from './explain.js';

// Remember Training and Game settings between visits (before the modes read them).
const SET_KEY = 'bgtrainer.settings';
(() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SET_KEY)) || {}; } catch {}
  document.querySelectorAll('.settings select[id], .settings input[type=checkbox][id]').forEach(el => {
    if (el.id in saved) el.type === 'checkbox' ? (el.checked = saved[el.id]) : (el.value = saved[el.id]);
    el.addEventListener('change', () => {
      saved[el.id] = el.type === 'checkbox' ? el.checked : el.value;
      try { localStorage.setItem(SET_KEY, JSON.stringify(saved)); } catch {}
    });
  });
})();

let trainer, analyzer, play;
let trainerStarted = false;

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  if (name === 'stats') renderStats();
  if (name !== 'watch' && typeof watch !== 'undefined') watch.pause();
  if (name === 'train' && !trainerStarted) { trainerStarted = true; engineReady.then(() => trainer.next()); }
  history.replaceState(null, '', '#' + name);
}

document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (b) showTab(b.dataset.tab);
});

trainer = new Trainer((board, dice) => { analyzer.load(board, dice); showTab('analyze'); });
analyzer = new Analyzer((board, dice, cube) => { showTab('play'); play.newGame({ board, dice, cube }); });
play = new Play();
const review = new Review();
const watch = new Watch();
window.bgApp = { trainer, analyzer, play, review, watch }; // handy for debugging in the console

engineReady.then(() => {
  const s = $('#engine-status');
  s.querySelector('.es-text').textContent = 'GNUbg engine ready';
  s.title = 'GNUbg engine ready';
  s.classList.add('ready');
});

// analysis engine (shared by Train, Analyze, Review and Play's hints)
document.querySelectorAll('.engine-pref').forEach(sel => {
  sel.value = prefs().engine === 'sage' ? 'sage' : 'gnubg';
  sel.addEventListener('change', () => {
    setPref('engine', sel.value);
    document.querySelectorAll('.engine-pref').forEach(o => (o.value = sel.value));
    if (sel.value === 'sage') sageEngine.ready().catch(() => {});
  });
});
if (prefs().engine === 'sage') sageEngine.ready().catch(() => {});
$('#p-engine')?.addEventListener('change', e => { if (e.target.value !== 'gnubg') sageEngine.ready().catch(() => {}); });
onSageStatus(st => {
  const s = $('#engine-status');
  const txt = { loading: 'Loading Open Sage (13 MB, first time only)…', ready: 'GNUbg + Open Sage ready', failed: 'Open Sage could not load' }[st];
  s.querySelector('.es-text').textContent = txt; s.title = txt;
  s.classList.toggle('ready', st === 'ready');
});

// one-tap moves preference (shared by Train and Play)
document.querySelectorAll('.quick-pref').forEach(cb => {
  cb.checked = prefs().quick;
  cb.addEventListener('change', () => {
    setPref('quick', cb.checked);
    document.querySelectorAll('.quick-pref').forEach(o => (o.checked = cb.checked));
    for (const m of [trainer, play]) if (m.input) { m.input.quick = cb.checked; m.input.selected = null; }
  });
});

// offline / installable app
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Train settings changes → new position
['#t-type', '#t-phase', '#t-diff'].forEach(sel => $(sel).addEventListener('change', () => trainer.next()));

function renderStats() {
  const s = loadStats();
  const root = $('#stats');
  root.innerHTML = '';
  const bucket = (title, b) => {
    const rate = b.n ? 1000 * b.loss / b.n : 0;
    const order = ['best', 'good', 'doubtful', 'error', 'blunder'];
    const labels = { best: 'Best', good: 'Good', doubtful: 'Doubtful', error: 'Error', blunder: 'Blunder' };
    return h('div', { class: 'card' },
      h('h3', {}, title),
      h('div', { class: 'big' }, b.n ? rate.toFixed(1) : '—'),
      h('p', { class: 'small' }, 'Error rate: average equity lost per decision × 1000 (lower is better). Roughly: under 5 is world class, 5–10 expert, 10–20 strong club player.'),
      h('div', { class: 'kv' }, h('span', {}, 'Decisions'), h('span', {}, b.n),
        ...order.flatMap(k => [h('span', {}, labels[k]), h('span', {}, b.classes[k] || 0)])));
  };
  const all = { n: s.checker.n + s.cube.n, loss: s.checker.loss + s.cube.loss, classes: {} };
  for (const k of ['best', 'good', 'doubtful', 'error', 'blunder']) all.classes[k] = (s.checker.classes[k] || 0) + (s.cube.classes[k] || 0);
  root.append(bucket('Overall', all), bucket('Checker play', s.checker), bucket('Cube decisions', s.cube));

  // trend: rolling error rate over last decisions
  const hist = s.history.slice(-300);
  const trend = h('div', { class: 'card' }, h('h3', {}, 'Trend (rolling 25 decisions)'));
  if (hist.length >= 5) {
    const pts = [];
    for (let i = 0; i < hist.length; i++) {
      const win = hist.slice(Math.max(0, i - 24), i + 1);
      pts.push(1000 * win.reduce((a, x) => a + x.loss, 0) / win.length);
    }
    const max = Math.max(...pts, 10);
    const W = 300, H = 80;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, pts.length - 1) * W).toFixed(1)},${(H - p / max * (H - 4) - 2).toFixed(1)}`).join(' ');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'spark'); svg.setAttribute('preserveAspectRatio', 'none');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d);
    svg.append(path);
    trend.append(svg, h('p', { class: 'small' }, `Latest: ${pts[pts.length - 1].toFixed(1)} · peak of chart: ${max.toFixed(0)}`));
  } else trend.append(h('p', { class: 'small' }, 'Play a few more positions to see a trend.'));
  root.append(trend);

  // games vs GNUbg
  const ph = (s.playHistory || []).filter(x => x.kind !== 'match game');
  const pc = h('div', { class: 'card' }, h('h3', {}, 'Games and matches vs GNUbg'));
  if (!ph.length) pc.append(h('p', { class: 'small' }, 'Finished games and matches (with grading on) show up here with their GNUbg rating.'));
  else {
    const ul = h('ul', { class: 'blunders' });
    for (const x of ph.slice(0, 15)) ul.append(h('li', {},
      h('span', {}, new Date(x.t).toLocaleDateString(), ' · ', x.kind),
      h('span', {}, h('b', {}, x.rating), ` · ${(1000 * x.loss / x.n).toFixed(1)} (${x.n} decisions)`)));
    pc.append(ul);
  }
  root.append(pc);

  // blunder log
  const card = h('div', { class: 'card' }, h('h3', {}, 'Mistakes to review'));
  if (!s.blunders.length) card.append(h('p', { class: 'small' }, 'Errors and blunders (losing 0.08 or more) show up here so you can try them again.'));
  const ul = h('ul', { class: 'blunders' });
  for (const b of s.blunders.slice(0, 40)) {
    const what = b.scenario === 'checker' ? `${b.dice[0]}-${b.dice[1]}: you ${b.yours}, best ${b.best}` : `${b.scenario === 'take' ? 'Take/pass' : 'Double'}: you ${b.yours}, correct ${b.best}`;
    ul.append(h('li', {},
      h('span', {}, h('b', {}, classify(b.loss).label), ` −${b.loss.toFixed(3)} · ${what}`),
      h('button', { class: 'link', onclick: () => { showTab('train'); trainer.next(b); } }, 'retry')));
  }
  card.append(ul);
  root.append(card);

  root.append(aiSettingsCard());
  root.append(h('div', { class: 'card' }, h('h3', {}, 'Data'),
    h('p', { class: 'small' }, 'Your stats are stored only in this browser.'),
    h('div', { class: 'buttons' }, h('button', { onclick: () => { if (confirm('Erase all training stats?')) { resetStats(); renderStats(); } } }, 'Reset stats'))));
}

const start = (location.hash || '#train').slice(1);
showTab(['train', 'analyze', 'play', 'review', 'watch', 'stats'].includes(start) ? start : 'train');

// ---------- draggable divider between board and side panel ----------
const SPLIT_KEY = 'bgtrainer.boardWidth';
function setBoardWidth(px) {
  const st = document.documentElement.style;
  if (!px) { st.removeProperty('--board-col'); st.removeProperty('--board-px'); st.removeProperty('--board-max'); return; }
  st.setProperty('--board-col', px + 'px');
  st.setProperty('--board-px', px + 'px');
  st.setProperty('--board-max', 'none');
}
try { setBoardWidth(+localStorage.getItem(SPLIT_KEY) || 0); } catch {}
document.querySelectorAll('.splitter').forEach(sp => {
  let lastTap = 0;
  sp.addEventListener('pointerdown', e => {
    const now = Date.now();
    if (now - lastTap < 350) { setBoardWidth(0); try { localStorage.removeItem(SPLIT_KEY); } catch {} return; }
    lastTap = now;
    const wrap = sp.previousElementSibling;
    const left = wrap.getBoundingClientRect().left;
    sp.setPointerCapture(e.pointerId);
    sp.classList.add('dragging'); document.body.classList.add('resizing');
    const move = ev => {
      const max = window.innerWidth - left - 240;
      const px = Math.round(Math.max(280, Math.min(max, ev.clientX - left - 7)));
      setBoardWidth(px);
    };
    const up = ev => {
      sp.releasePointerCapture(e.pointerId);
      sp.classList.remove('dragging'); document.body.classList.remove('resizing');
      sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up);
      const v = getComputedStyle(document.documentElement).getPropertyValue('--board-px');
      try { if (v) localStorage.setItem(SPLIT_KEY, parseInt(v, 10)); } catch {}
    };
    sp.addEventListener('pointermove', move);
    sp.addEventListener('pointerup', up);
  });
});

window.addEventListener('hashchange', () => {
  const t = location.hash.slice(1);
  if (['train', 'analyze', 'play', 'review', 'watch', 'stats'].includes(t)) showTab(t);
});
