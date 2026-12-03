// engines.js — which engine analyzes (GNUbg or Open Sage), chosen in settings.
import { mainEngine } from './engine.js';
import { sageEngine } from './sage.js';
import { prefs } from './ui.js';

export { sageEngine, mainEngine };
export const engineById = id => (id === 'sage' ? sageEngine : mainEngine);
export const engineName = e => (e === sageEngine ? 'Open Sage' : 'GNUbg');
export const analysisEngineId = () => (prefs().engine === 'sage' ? 'sage' : 'gnubg');
// `gnubg` lets callers pass a match-specific GNUbg worker; Open Sage takes the match per call.
export function analysisEngine(gnubg = mainEngine) { return analysisEngineId() === 'sage' ? sageEngine : gnubg; }
export const analysisName = () => engineName(analysisEngine());
export const analyzeMoves = (...a) => analysisEngine().analyzeMoves(...a);
export const analyzeCube = (...a) => analysisEngine().analyzeCube(...a);
