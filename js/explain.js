// explain.js — optional "Explain" button: sends the position and GNUbg's numbers
// to Claude (Anthropic API) using the user's own API key, stored only in this browser.
import * as BG from './bg.js';
import { h } from './ui.js';
import { analysisName } from './engines.js';

const KEY = 'bgtrainer.ai';
export const MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (recommended)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (faster, cheaper)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (most thorough, priciest)' },
];

export function aiSettings() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
export function saveAiSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }
export const aiReady = () => !!aiSettings().key;

// ---------- describing positions in words GNUbg's numbers can back up ----------
const pt = i => (i === 24 ? 'bar' : i === -1 ? 'off' : String(i + 1));

function sideText(side, mine) {
  const parts = [];
  for (let i = 23; i >= 0; i--) {
    const n = side[i];
    if (!n) continue;
    parts.push(`${mine ? i + 1 : 24 - i}:${n}`); // opponent shown in the mover's numbering
  }
  if (side[24]) parts.push(`bar:${side[24]}`);
  const off = BG.offCount(side);
  if (off) parts.push(`off:${off}`);
  return parts.join(', ');
}

export function positionText(board) {
  return [
    'Points are numbered 1-24 from the player to move\'s point of view (1 = their ace point; they move from 24 toward 1 and bear off from 1-6).',
    `Player to move (X): ${sideText(board.me, true)}. Pip count ${BG.pips(board.me)}.`,
    `Opponent (O), in X's numbering: ${sideText(board.opp, false)}. Pip count ${BG.pips(board.opp)}.`,
    BG.isRace(board) ? 'There is no contact left: it is a pure race.' : '',
  ].filter(Boolean).join('\n');
}

// How many of the opponent's 36 rolls hit at least one of X's checkers after this move.
function shotsAgainst(after) {
  const opp = BG.swap(after);
  let shots = 0;
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) {
    const hits = BG.legalSequences(opp, a, b).some(s => s.steps.some(st => st.hit));
    if (hits) shots += a === b ? 1 : 2;
  }
  return shots;
}

function moveFacts(board, notation) {
  const after = BG.applyNotation(board, notation);
  const made = [], blots = [];
  for (let i = 0; i < 24; i++) {
    if (after.me[i] >= 2 && board.me[i] < 2) made.push(i + 1);
    if (after.me[i] === 1) blots.push(i + 1);
  }
  const hits = after.opp[24] - board.opp[24];
  const facts = [];
  if (hits > 0) facts.push(`hits ${hits} checker${hits > 1 ? 's' : ''}`);
  if (made.length) facts.push(`makes point${made.length > 1 ? 's' : ''} ${made.join(', ')}`);
  facts.push(blots.length ? `leaves blots on ${blots.join(', ')}` : 'leaves no blots');
  if (!BG.isRace(after)) {
    const s = shotsAgainst(after);
    facts.push(`opponent hits with ${s}/36 rolls`);
  }
  const backBefore = board.me[23] + board.me[22] + board.me[21] + board.me[24];
  const backAfter = after.me[23] + after.me[22] + after.me[21] + after.me[24];
  if (backAfter < backBefore) facts.push(`moves ${backBefore - backAfter} back checker${backBefore - backAfter > 1 ? 's' : ''} out of the opponent's home board`);
  return facts.join('; ');
}

function cubeText(cube, match) {
  const c = !cube || cube.owner === 'centre' || !cube.owner ? `Cube centred at ${cube?.value || 1}.` : `Cube at ${cube.value}, owned by ${cube.owner === 'me' ? 'X' : 'O'}.`;
  if (!match || !match.length) return c + ' Money game.';
  return c + ` ${match.length}-point match; score X ${match.me}, O ${match.opp}${match.crawford ? ' (Crawford game)' : ''}.`;
}

const pct = x => (100 * x).toFixed(1) + '%';

// ctx: { board, dice, moves (GNUbg ranked), yourKey?, cube?, match? }
export function checkerPrompt(ctx) {
  const top = ctx.moves.slice(0, 5);
  const yours = ctx.yourKey ? ctx.moves.find(m => m.key === ctx.yourKey) : null;
  const list = top.includes(yours) || !yours ? top : top.concat([yours]);
  const best = ctx.moves[0].eq;
  const lines = list.map(m => {
    const p = m.probs ? ` Win ${pct(m.probs[0])}, X gammons ${pct(m.probs[1])}, O gammons ${pct(m.probs[4])}.` : '';
    return `#${m.rank} ${m.move}${m === yours ? '  <-- the player chose this' : ''}: equity ${m.eq.toFixed(3)}${m.rank > 1 ? ` (${(m.eq - best).toFixed(3)} vs best)` : ''}.${p} Facts: ${moveFacts(ctx.board, m.move)}.`;
  });
  return [
    positionText(ctx.board),
    cubeText(ctx.cube, ctx.match),
    `Roll: ${ctx.dice[0]}-${ctx.dice[1]}.`,
    '',
    `${analysisName()}'s ranking (${ctx.moves.length} legal moves):`,
    ...lines,
    '',
    yours && yours.rank > 1
      ? `Explain why the engine prefers ${ctx.moves[0].move} over the player's ${yours.move}, and what the player's move gives up.`
      : `Explain why ${ctx.moves[0].move} is the best play and what makes the main alternatives worse.`,
  ].join('\n');
}

// c: analyzeCube result from the doubler's view; role: 'double' | 'take'
export function cubePrompt(ctx) {
  const c = ctx.cube;
  return [
    positionText(ctx.board),
    cubeText(ctx.cubeState, ctx.match),
    'X is on roll and considering doubling (before rolling).',
    '',
    `${analysisName()} cube analysis (cubeful equities from X's side, per unit of the current cube):`,
    `No double ${c.nd.toFixed(3)}; Double/take ${c.dt.toFixed(3)}; Double/pass ${c.dp.toFixed(3)}. Proper action: ${c.proper}.`,
    c.probs ? `Cubeless chances: X wins ${pct(c.probs[0])} (gammons ${pct(c.probs[1])}, backgammons ${pct(c.probs[2])}); O wins ${pct(c.probs[3])} (gammons ${pct(c.probs[4])}).` : '',
    '',
    ctx.question || (ctx.role === 'take'
      ? 'The player is O, deciding whether to take or pass. Explain the engine\'s verdict for O.'
      : 'Explain the engine\'s verdict on whether X should double, and whether O should take.'),
  ].filter(Boolean).join('\n');
}

const SYSTEM = `You are a friendly backgammon coach helping an improving adult player understand a backgammon engine's analysis (GNU Backgammon or Open Sage).
Rules:
- The engine's ranking and numbers are correct. Never contradict them or rank the moves differently.
- Base every claim on the data given (points made, blots, shots out of 36, pip counts, win and gammon chances). Do not invent tactics you cannot see in the data.
- Name the general principle at work (for example: escaping back checkers, building a prime, safety vs. builders, slotting, racing lead, gammon chances, take points).
- Use the player's point numbers as given. Write in plain language, 120 to 180 words, no headings, at most one short list.
- If the difference between moves is tiny (under 0.02), say they are nearly equal.`;

export async function askClaude(userText) {
  const s = aiSettings();
  if (!s.key) throw new Error('No API key set. Add one in Stats → AI explanations.');
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': s.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model: s.model || MODELS[0].id, max_tokens: 700, system: SYSTEM, messages: [{ role: 'user', content: userText }] }),
    });
  } catch {
    throw new Error('Could not reach the Anthropic API. Check your internet connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    if (res.status === 401) throw new Error('The API key was rejected. Check it in Stats → AI explanations.');
    if (res.status === 429) throw new Error('Rate or spending limit reached: ' + msg);
    throw new Error(`API error ${res.status}: ${msg}`);
  }
  return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
}

// An "Explain" button that fills `out` with Claude's explanation of getPrompt().
export function explainButton(getPrompt, out) {
  const btn = h('button', { class: 'explain-btn' }, '✨ Explain');
  btn.addEventListener('click', async () => {
    if (!aiReady()) {
      out.innerHTML = '';
      out.append(h('div', { class: 'explain' }, 'To use Explain, add your own Anthropic API key in ', h('b', {}, 'Stats → AI explanations'), '.'));
      return;
    }
    btn.disabled = true;
    out.innerHTML = '';
    const box = h('div', { class: 'explain' }, h('span', { class: 'small' }, 'Asking Claude…'));
    out.append(box);
    try {
      const prompt = await getPrompt();
      const text = await askClaude(prompt);
      box.innerHTML = '';
      for (const para of text.split(/\n{2,}/)) box.append(h('p', {}, para));
      box.append(h('p', { class: 'small' }, `Explanation written by Claude from ${analysisName()}'s numbers. The engine's ranking is the authority; the wording can be imperfect.`));
    } catch (e) {
      box.innerHTML = '';
      box.append(h('p', {}, '⚠ ' + e.message));
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

// Settings card for the Stats page.
export function aiSettingsCard() {
  const s = aiSettings();
  const keyIn = h('input', { type: 'password', placeholder: 'sk-ant-…', value: s.key || '', autocomplete: 'off', spellcheck: 'false' });
  const model = h('select', {}, ...MODELS.map(m => h('option', { value: m.id }, m.label)));
  model.value = s.model || MODELS[0].id;
  const status = h('p', { class: 'small' }, s.key ? 'A key is saved in this browser.' : 'No key saved.');
  const save = () => { saveAiSettings({ key: keyIn.value.trim(), model: model.value }); status.textContent = keyIn.value.trim() ? 'Saved in this browser.' : 'No key saved.'; };
  return h('div', { class: 'card' },
    h('h3', {}, 'AI explanations (optional)'),
    h('p', { class: 'small' }, 'Adds an "Explain" button next to the engine\'s answers. It sends the position and the engine\'s numbers to Claude using your own Anthropic API key, so usage is billed to your account. The key is stored only in this browser and sent only to Anthropic.'),
    h('p', { class: 'small' }, 'Get a key at ', h('a', { href: 'https://console.anthropic.com/settings/keys', target: '_blank', rel: 'noopener' }, 'console.anthropic.com'), '. Setting a monthly spend limit there is a good idea.'),
    h('label', {}, 'API key', keyIn),
    h('label', {}, 'Model', model),
    h('div', { class: 'buttons' },
      h('button', { class: 'primary', onclick: save }, 'Save'),
      h('button', { onclick: async () => {
        save(); status.textContent = 'Testing…';
        try { await askClaude('Reply with just: OK'); status.textContent = '✓ The key works.'; }
        catch (e) { status.textContent = '⚠ ' + e.message; }
      } }, 'Test'),
      h('button', { onclick: () => { keyIn.value = ''; saveAiSettings({}); status.textContent = 'Key removed from this browser.'; } }, 'Remove key')),
    status);
}

// Button + output area in one block.
export function explainBlock(getPrompt) {
  const out = h('div');
  return h('div', { class: 'explain-wrap' }, h('div', { class: 'buttons' }, explainButton(getPrompt, out)), out);
}
