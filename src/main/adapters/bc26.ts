import fs from 'node:fs';
import path from 'node:path';
import { javaBin, relTo } from '../java';
import { readMap, readMetrics, readResult } from './bc26-files';
import { decode } from './bc26-replay';
import { BC26 } from '../../shared/replay/types';
import type { Collected, LaunchSpec, Season } from './types';

export const REPLAY_TMP = 'match.partial.bc26', REPLAY = 'match.bc26';
/** Everything Battlecode 2026 specific. Facts are listed with their source in docs/ENGINE_NOTES.md. */
export const bc26: Season = {
  id: 'bc26', label: 'Battlecode 2026', replayExt: '.bc26', mapExt: '.map26', enabled: true,
  seed: { supported: false, why: 'The seed is stored inside each map file and the engine has no setting for it, so every map comes with exactly one seed.' },
  readMap, metrics: readMetrics, decode, rules: BC26,
  launch(s: LaunchSpec) {
    const p = (k: string, v: string | boolean) => `-Dbc.${k}=${v}`, rel = (f: string) => relTo(s.dir, f);
    return { runtime: 'java', file: javaBin(s.profile.javaHome), cwd: s.dir, args: [
      ...s.profile.jvmArgs, `-Xmx${s.heapMb}m`, `-Dbattlebench.attempt=${s.attemptId}`,
      '-cp', s.profile.classpath.map(rel).join(path.delimiter),
      p('server.wait-for-client', false), p('server.mode', 'headless'),
      p('server.websocket', false),                       // only the viewer connection; without this, games running side by side fight over one port
      p('game.map-path', rel(s.map.dir)), p('server.map-path', rel(s.map.dir)),
      p('server.robot-player-to-system-out', s.robotOutput), p('server.debug', false),
      p('engine.debug-methods', s.indicators), p('engine.enable-profiler', false), p('engine.show-indicators', s.indicators),
      p('game.team-a', s.a.package), p('game.team-b', s.b.package), p('game.team-a.language', 'java'), p('game.team-b.language', 'java'),
      p('game.team-a.url', rel(s.a.classes)), p('game.team-b.url', rel(s.b.classes)), p('game.team-a.package', s.a.package), p('game.team-b.package', s.b.package),
      p('game.maps', s.map.name), p('server.validate-maps', true), p('server.alternate-order', false),
      p('server.save-file', REPLAY_TMP),
      s.profile.mainClass, ...s.profile.programArgs] };
  },
  collect(dir, expect): Collected {
    const log = readTail(path.join(dir, 'stdout.log')), errs = readTail(path.join(dir, 'stderr.log')), detail = (errs + '\n' + log).trim().slice(-3000);
    const tmp = path.join(dir, REPLAY_TMP), done = path.join(dir, REPLAY), file = fs.existsSync(done) ? done : tmp;
    if (!fs.existsSync(file)) return { ok: false, error: explain(detail) ?? 'The engine stopped without writing a replay', detail };
    try {
      const r = readResult(fs.readFileSync(file));
      if (r.teamA !== expect.a || r.teamB !== expect.b || r.map.name !== expect.map) return { ok: false, error: `Replay is about another game: ${r.teamA} v ${r.teamB} on ${r.map.name}`, detail };
      // the engine silently takes a built-in map of the same name when it cannot find the file it was given
      if (expect.mapFile) { const m = readMap(fs.readFileSync(expect.mapFile)); if (m.grid !== r.map.grid || m.width !== r.map.width || m.seed !== r.map.seed) return { ok: false, error: `The engine played another version of the map ${r.map.name} than the frozen one`, detail }; }
      const line = /\((A|B)\) wins \(round (\d+)\)/.exec(log);                    // second witness: what the engine printed
      if (!line) return { ok: false, error: 'The engine did not print a result', detail };
      if (r.winner !== null && (line[1] !== r.winner || Number(line[2]) !== r.rounds)) return { ok: false, error: `Replay and engine output disagree (${r.winner} in ${r.rounds} / ${line[1]} in ${line[2]})`, detail };
      if (file === tmp) fs.renameSync(tmp, done);
      return { ok: true, winner: r.winner, rounds: r.rounds, reason: r.reason, replay: done };
    } catch (e) { return { ok: false, error: `Replay cannot be read: ${e instanceof Error ? e.message : e}`, detail }; }
  },
};
function explain(t: string): string | null {
  if (/OutOfMemoryError/.test(t)) return 'The game ran out of memory. Raise "Memory per game" in Settings.';
  const m = /Can't load map: (\S+)/.exec(t) ?? /Invalid map: name \(([^)]+)\)/.exec(t); if (m) return `The engine refused the map ${m[1]}`;
  if (/UnsupportedClassVersionError/.test(t)) return 'A bot or the engine needs a newer Java version than the one selected';
  if (/Can't load (from nonexistent file|player)/.test(t)) return 'The engine could not load one of the bots';
  return null;
}
export function readTail(f: string, n = 200000): string { try { const s = fs.statSync(f), h = fs.openSync(f, 'r'), k = Math.min(n, s.size), b = Buffer.alloc(k); fs.readSync(h, b, 0, k, s.size - k); fs.closeSync(h); return b.toString('utf8'); } catch { return ''; } }
