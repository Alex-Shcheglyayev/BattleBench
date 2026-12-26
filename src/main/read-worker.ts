import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { season } from './adapters';
import { buffers } from './adapters/bc26-replay';
import type { Limits } from '../shared/replay/flags';
import { readArt } from './art';
import { standings } from '../shared/bench';
import type { StandingsAsk } from './service';
import { collectWithDigest, firstDifference, flagsOf, openFile, studyOf, type Extra } from './read';

type Ask = { id: number; season: string; arg: string } & ({ what: 'collect'; expect: { a: string; b: string; map: string; mapFile?: string } } | { what: 'metrics' } | { what: 'art' } | { what: 'same'; other: string } | ({ what: 'study'; limits: Limits } & Extra) | ({ what: 'standings' } & StandingsAsk) | ({ what: 'open' } & Extra) | ({ what: 'flags'; limits: Limits } & Extra));
/** Reads replays away from the main thread, so a large file never makes the window stutter. */
parentPort!.on('message', (m: Ask) => {
  const say = (value: unknown, move: ArrayBuffer[] = []) => parentPort!.postMessage({ id: m.id, value }, move);
  try {
    if (m.what === 'same') say(firstDifference(m.season, m.arg, m.other)); else if (m.what === 'study') say(studyOf(m.season, m.arg, m)); else if (m.what === 'art') { const a = readArt(m.arg); say(a, Object.values(a).map(x => x.buffer as ArrayBuffer)); } else if (m.what === 'standings') say(standings(m.manifest, m.suite, m.builds, m.champion, m.opened)); else if (m.what === 'collect') say(collectWithDigest(m.season, m.arg, m.expect)); else if (m.what === 'metrics') say(season(m.season)!.metrics(fs.readFileSync(m.arg)));
    else if (m.what === 'open') { const r = openFile(m.season, m.arg, m); say(r, buffers(r.doc)); } else say(flagsOf(m.season, m.arg, m));
  } catch (e) { parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) }); }
});
