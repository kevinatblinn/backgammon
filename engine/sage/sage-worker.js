// Runs Open Sage (WebAssembly, built from markbgsage/bgsage) off the main thread.
// Messages in: { id, cmd: 'moves'|'eval'|'cube', ... }   out: { id, res } | { id, error } | { ready } | { failed }
importScripts('sage.js');

let M = null, bp = 0, cp = 0;

async function init() {
  const [man, weights] = await Promise.all([
    fetch('manifest.json').then(r => r.json()),
    fetch('weights.bin').then(r => { if (!r.ok) throw new Error('weights download failed'); return r.arrayBuffer(); }),
  ]);
  M = await createSage();
  const u8 = new Uint8Array(weights);
  M.FS.mkdir('/w');
  const written = new Set();
  for (const n of [...man.nets, man.bearoff]) {
    if (!written.has(n.name)) { M.FS.writeFile('/w/' + n.name, u8.subarray(n.off, n.off + n.size)); written.add(n.name); }
  }
  const s = x => { const n = M.lengthBytesUTF8(x) + 1, p = M._malloc(n); M.stringToUTF8(x, p, n); return p; };
  const ok = M._sg_create(s(man.type), s(man.nets.map(n => '/w/' + n.name).join('\n')),
    s(man.nets.map(n => n.hidden).join(',')), s('/w/' + man.bearoff.name));
  if (!ok) throw new Error('Open Sage failed to start: ' + M.UTF8ToString(M._sg_error()));
  bp = M._malloc(104); cp = M._malloc(104);
}

function take(p) {
  if (!p) throw new Error(M.UTF8ToString(M._sg_error()) || 'Open Sage error');
  const r = M.UTF8ToString(p); M._sg_free(p); return JSON.parse(r);
}
const G = g => [g.cv || 1, g.co || 0, g.a1 || 0, g.a2 || 0, g.cr ? 1 : 0];

const ready = init().then(() => postMessage({ ready: true }), e => postMessage({ failed: String(e.message || e) }));

onmessage = async e => {
  const m = e.data;
  await ready;
  if (!M) { postMessage({ id: m.id, error: 'Open Sage is not available' }); return; }
  try {
    let res;
    M.HEAP32.set(m.board, bp >> 2);
    if (m.cmd === 'moves') res = take(M._sg_moves(bp, m.d1, m.d2, ...G(m.g)));
    else if (m.cmd === 'eval') { M.HEAP32.set(m.cand, cp >> 2); res = take(M._sg_eval(bp, cp, m.ply, ...G(m.g))); }
    else if (m.cmd === 'cube') res = take(M._sg_cube(bp, m.ply, ...G(m.g)));
    else throw new Error('unknown command ' + m.cmd);
    postMessage({ id: m.id, res });
  } catch (err) {
    postMessage({ id: m.id, error: String(err.message || err) });
  }
};
