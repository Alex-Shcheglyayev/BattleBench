import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapFile, replayFile } from '../helpers/bc26';
import { readMap, readMetrics, readResult } from '../../src/main/adapters/bc26-files';
import { bc26 } from '../../src/main/adapters/bc26';
import { detect, findBots, findMaps, classPackage, gitHead } from '../../src/main/discovery';
import { GRADLE, has, M1, project, rounds, standinProject } from '../helpers/project';
import { ended, go, lab, tmp } from '../helpers/lab';
import { walk } from '../../src/main/files';
import { startProcess } from '../../src/main/host';
import type { EngineProfile, PlanInput } from '../../src/shared/types';

describe('Battlecode 2026 files (synthetic)', () => {
  it('reads a map as it is', () => { const m = readMap(mapFile(M1)); expect(m).toMatchObject({ name: 'Small', width: 6, height: 4, seed: 42, symmetry: 'rotation', walls: 2, dirt: 1, mines: 1 }); expect(m.grid).toBe('#d....' + '.am...' + '....b.' + '.....#'); });
  it('reads result and metrics', () => {
    const f = replayFile({ a: 'one', b: 'two', map: M1, rounds: rounds(60), winner: 2 }), r = readResult(f), m = readMetrics(f), at = (n: number) => m.checkpoints.find(c => c.round === n)?.values; expect(r).toMatchObject({ teamA: 'one', teamB: 'two', winner: 'B', rounds: 60, reason: 'All enemy rat kings destroyed' });
    expect(at(30)).toMatchObject({ delivered: [29, 58], bank: [971, 500], kings: [1, 2], babies: [2, 1], deaths: [0, 0], kingHealth: [571, 600], nearSpawn: [2, 1] }); expect(at(50)!.deaths).toEqual([1, 0]); expect(at(50)!.nearSpawn).toEqual([1, 1]);
    expect(at(30)!.stationary[0]).toBeCloseTo(100 * 29 / 60); expect(m.firstContact).toBe(25); expect(at(100)).toBeUndefined();                       // attacking a friend is no contact; a round that was not played is absent, not zero
  });
  it('refuses damaged files instead of guessing', () => { const f = replayFile({ a: 'a', b: 'b', map: M1, rounds: rounds(3), winner: 1 }); expect(() => readResult(f.subarray(0, 200))).toThrow(); expect(() => readResult(replayFile({ a: 'a', b: 'b', map: M1, rounds: rounds(3), winner: 1, footer: false }))).toThrow(/missing/); for (let i = 0; i < 60; i++) { const m = mapFile(M1); for (let k = 0; k < 6; k++) m[(i * 37 + k * 11) % m.length] ^= 0xff; try { readMap(m); } catch (e) { expect(e).toBeInstanceOf(Error); } } });
});

const profile: EngineProfile = { season: 'bc26', engineVersion: '1.2.4', clientVersion: null, origin: 'static', javaHome: '/jdk', javaVersion: '21', classpath: ['/d é/e/engine.jar', '/d é/e/scala.jar'], mainClass: 'battlecode.server.Main', jvmArgs: ['--add-opens=x=ALL-UNNAMED'], programArgs: ['-c=-'], engineHash: 'h', notes: [] };
const readMapBack = (f: string) => ({ ...M1, name: readMap(fs.readFileSync(f)).name, seed: readMap(fs.readFileSync(f)).seed! });
describe('starting a game', () => {
  const spec = (a: string, ac: string, b: string, bc: string) => bc26.launch({ attemptId: 'id-1', dir: '/d é/runs/1', profile, a: { package: a, classes: ac }, b: { package: b, classes: bc }, map: { name: 'Small', dir: '/d é/m', id: 'i' }, heapMb: 1500, indicators: true, robotOutput: false }), prop = (l: { args: string[] }, k: string) => l.args.find(x => x.startsWith(`-Dbc.${k}=`))?.split('=')[1];
  it('moves the class folder together with the package when sides are swapped', () => { const x = spec('mine', '/d é/s/mine', 'rivalbot', '/d é/s/ext two'), y = spec('rivalbot', '/d é/s/ext two', 'mine', '/d é/s/mine'); expect([prop(x, 'game.team-a'), prop(x, 'game.team-a.package'), prop(x, 'game.team-a.url'), prop(x, 'game.team-b.url')]).toEqual(['mine', 'mine', '../../s/mine', '../../s/ext two']); expect([prop(y, 'game.team-a'), prop(y, 'game.team-a.url'), prop(y, 'game.team-b'), prop(y, 'game.team-b.url')]).toEqual(['rivalbot', '../../s/ext two', 'mine', '../../s/mine']); });
  it('gives each game its own replay file, map folder and no network port', () => { const x = spec('a', '1', 'b', '2'); expect(prop(x, 'server.save-file')).toBe('match.partial.bc26'); expect(prop(x, 'game.map-path')).toBe('../../m'); expect(prop(x, 'server.websocket')).toBe('false'); expect(x.args).toContain('-Dbattlebench.attempt=id-1'); expect(x.args.at(-1)).toBe('-c=-'); expect(x.args.join(' ')).toMatch(/^[ -~]*$/); });
  it('accepts a result only when replay and engine output agree', () => {
    const d = tmp('collect'), w = (log: string, f: Uint8Array | null) => { for (const n of fs.readdirSync(d)) fs.rmSync(path.join(d, n)); fs.writeFileSync(path.join(d, 'stdout.log'), log); if (f) fs.writeFileSync(path.join(d, 'match.partial.bc26'), f); return bc26.collect(d, { a: 'one', b: 'two', map: 'Small' }); }, f = replayFile({ a: 'one', b: 'two', map: M1, rounds: rounds(5), winner: 2 });
    expect(w('[server]     two (B) wins (round 5)', f)).toMatchObject({ ok: true, winner: 'B', rounds: 5 }); expect(fs.existsSync(path.join(d, 'match.bc26'))).toBe(true);
    expect(w('two (B) wins (round 6)', f)).toMatchObject({ ok: false, error: expect.stringContaining('disagree') }); expect(w('', f)).toMatchObject({ ok: false }); expect(w('java.lang.OutOfMemoryError: Java heap space', null)).toMatchObject({ ok: false, error: expect.stringContaining('memory') });
    const mf = path.join(tmp('map'), 'Small.map26'); fs.writeFileSync(mf, mapFile({ ...M1, walls: [0, 5] })); w('two (B) wins (round 5)', f); expect(bc26.collect(d, { a: 'one', b: 'two', map: 'Small', mapFile: mf })).toMatchObject({ ok: false, error: expect.stringContaining('another version of the map') });
    expect(w('two (B) wins (round 5)', replayFile({ a: 'one', b: 'other', map: M1, rounds: rounds(5), winner: 2 }))).toMatchObject({ ok: false, error: expect.stringContaining('another game') }); expect(w('x', f.subarray(0, 90))).toMatchObject({ ok: false, error: expect.stringContaining('cannot be read') });
  });
});

describe.skipIf(!has('javac'))('a project folder', () => {
  it('finds bots and maps without running or changing anything', () => {
    const d = project(), before = walk(d).map(f => `${f.rel} ${f.size} ${f.mtime}`), det = detect(d), bots = findBots(d, det), maps = findMaps(d, det, path.join(d, 'engine-libs', 'battlecode26-java-1.2.4.jar')), b = (p: string) => bots.find(x => x.package === p)!; expect(det).toMatchObject({ season: 'bc26', supported: true, engineVersion: '1.2.4', javaMajor: 21, mainClass: 'battlecode.server.Main', jvmArgs: ['--add-opens=java.base/a=ALL-UNNAMED'] });
    expect(bots.map(x => x.package).sort()).toEqual(['Rival38', 'Rival41', 'alpha', 'alpha_debug', 'broken', 'moved', 'py']); expect([b('alpha').debug, b('alpha_debug').debug, b('Rival41').debug]).toEqual(['competition', 'debug', 'unknown']); expect(b('Rival41').root).toBe('bench/opponents/rivals Rival41'); expect(b('moved').problems[0]).toContain('elsewhere'); expect(b('py').problems).toHaveLength(1);
    expect(maps.filter(m => m.entry.name === 'Hall').map(m => [m.entry.source, m.entry.duplicateName])).toEqual(expect.arrayContaining([['built in', true], ['maps', true]])); expect(maps.find(m => m.entry.name === 'Wrong')!.entry.problem).toContain('Right'); expect(maps.find(m => m.entry.name === 'bad')!.entry).toMatchObject({ grid: null, problem: expect.stringContaining('cannot be read') }); expect(walk(d).map(f => `${f.rel} ${f.size} ${f.mtime}`)).toEqual(before);
  });
  it('names seasons it cannot run', () => { const d = tmp('old'); fs.writeFileSync(path.join(d, 'build.gradle'), GRADLE.replaceAll('26', '25')); expect(detect(d)).toMatchObject({ season: 'bc25', supported: false, message: expect.stringContaining('2025') }); expect(detect(tmp('none')).message).toContain('build.gradle'); });
  it('reads package names from class files and commits from .git', () => { const d = project(), f = path.join(d, 'bench/opponents/rivals Rival41/Rival41/RobotPlayer.class'); expect(classPackage(fs.readFileSync(f))).toBe('Rival41'); expect(classPackage(new Uint8Array(20))).toBeNull(); fs.mkdirSync(path.join(d, '.git/refs/heads'), { recursive: true }); fs.writeFileSync(path.join(d, '.git/HEAD'), 'ref: refs/heads/main\n'); expect(gitHead(d)).toBeNull(); fs.writeFileSync(path.join(d, '.git/refs/heads/main'), 'a'.repeat(40)); expect(gitHead(d)).toBe('a'.repeat(40)); });
  it('freezes, compiles once per bot and plays a full schedule with a stand-in engine', async () => {
    const d = project(), seen: string[][] = [], L = await lab({ demo: false, host: { start: (l, o, e) => { seen.push(l.args); const p = (k: string) => l.args.find(x => x.startsWith(`-Dbc.${k}=`))!.slice(6 + k.length), a = p('game.team-a'), b = p('game.team-b'), w = a === 'alpha' ? 1 : 2, m = readMapBack(path.join(l.cwd, p('game.map-path'), p('game.maps') + '.map26')); fs.writeFileSync(path.join(l.cwd, p('server.save-file')), replayFile({ a, b, map: m, rounds: rounds(4), winner: w as 1 | 2 })); return startProcess(process.execPath, ['-e', `console.log('(${w === 1 ? 'A' : 'B'}) wins (round 4)')`], l.cwd, o, e, false); } } });
    try {
      await L.s.openProject(d); L.s.saveSettings({ minFreeGb: 0 }); const b = (p: string) => L.s.bots().find(x => x.package === p)!.id, base: PlanInput = { mode: 'compare', name: '', baselines: [b('alpha')], candidates: [b('alpha_debug')], opponents: [b('Rival41'), b('Rival38')], maps: L.s.maps().filter(m => m.name === 'Hall').map(m => m.id), sides: ['A', 'B'], order: 'interleave', workers: 2, retention: 'all', purpose: 'tuning', changeSummary: '', reuse: false };
      expect(L.s.preview(base).issues.map(i => i.code)).toContain('trust'); expect(() => go(L.s, base)).toThrow(/trusted/); L.s.trustProject(true);
      const before = walk(d).map(f => `${f.rel} ${f.size} ${f.mtime}`), id = go(L.s, base); await ended(L.s, id); const r = L.s.results(id); expect(r.message).toBeNull(); expect(r.rows).toHaveLength(16); expect(r.rows.every(x => x.status === 'done')).toBe(true); expect(walk(d).map(f => `${f.rel} ${f.size} ${f.mtime}`)).toEqual(before);
      const snap = r.snapshots.find(s => s.package === 'alpha')!; expect(fs.existsSync(path.join(L.s.snaps.classes(snap.id), 'shared', 'Util.class'))).toBe(true); expect(fs.existsSync(path.join(L.s.snaps.dir(snap.id), 'src', 'shared', 'Util.java'))).toBe(true); expect(fs.existsSync(path.join(L.s.snaps.dir(snap.id), 'src', 'broken'))).toBe(false); for (const a of seen) expect(a.join(' ')).not.toContain(d);       // nothing runs from the project
      const pair = await L.s.pair({ baseline: r.rows[0].jobId, candidate: r.rows[1].jobId }); expect(pair.buildDiff!.some(f => f.lines.includes('DBG = true'))).toBe(true); expect(new Set(r.rows.map(x => x.mapId)).size).toBe(2);        // the two maps called Hall stay apart
      const bad = go(L.s, { ...base, candidates: [b('broken')] }); await ended(L.s, bad); expect(L.s.results(bad).message).toMatch(/broken does not compile[\s\S]*RobotPlayer.java[\s\S]*No game was started/); expect(seen).toHaveLength(16);
    } finally { await L.close(); }
  });
  it('starts real Java processes that can use everything they are given', async () => {
    const d = standinProject(), L = await lab({ demo: false });
    try {
      await L.s.openProject(d); L.s.saveSettings({ minFreeGb: 0 }); L.s.trustProject(true); const b = (p: string) => L.s.bots().find(x => x.package === p)!.id, id = go(L.s, { mode: 'compare', name: '', baselines: [b('alpha')], candidates: [b('alpha_strong')], opponents: [b('Rival41'), b('Rival38')], maps: L.s.maps().filter(m => ['Hall', 'Small'].includes(m.name)).map(m => m.id), sides: ['A', 'B'], order: 'interleave', workers: 2, retention: 'all', purpose: 'tuning', changeSummary: '', reuse: false }); await ended(L.s, id);
      const r = L.s.results(id); expect(r.message).toBeNull(); expect(r.rows.map(x => x.error).filter(Boolean)).toEqual([]); expect(r.rows).toHaveLength(24); expect(r.rows.filter(x => x.version === 'candidate').every(x => x.outcome === 'win')).toBe(true); expect(r.rows.filter(x => x.version === 'baseline' && x.outcome === 'win')).toHaveLength(6);      // the baseline only wins as Team A
      expect(L.s.logs(r.rows[0].jobId).attempts[0].stdout).toContain('attempt-1');
    } finally { await L.close(); }
  });
});
