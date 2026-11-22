// Runs GNU Backgammon (compiled to WebAssembly) off the main thread.
// Messages in:  { id, cmds: [string] }   Messages out: { id, res: [string] } or { ready: true }
importScripts('gnubg.js');

let M = null;
let out = [];

// ?match=N starts a match engine (starting a new game mid-match crashes this
// build, so each match length gets its own fresh worker).
const matchLen = +(new URLSearchParams(self.location.search).get('match') || 0);
const INIT = [
  'set player 0 human',
  'set player 1 human',
  'set jacoby off',
  'set beavers 0',
  matchLen ? `new match ${matchLen}` : 'new game',
  'set turn somebody',
];

const ready = createGnubg({
  print: s => out.push(s),
  printErr: s => out.push('ERR ' + s),
}).then(mod => {
  M = mod;
  M._start();
  INIT.forEach(run);
  postMessage({ ready: true });
});

function run(c) {
  out = [];
  M.ccall('run_command', null, ['string'], [c]);
  return out.filter(l => !l.startsWith('board:')).join('\n');
}

onmessage = async e => {
  await ready;
  const { id, cmds } = e.data;
  try {
    postMessage({ id, res: cmds.map(run) });
  } catch (err) {
    postMessage({ id, error: String(err) });
  }
};
