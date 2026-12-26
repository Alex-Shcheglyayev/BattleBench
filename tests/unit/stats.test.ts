import { describe, expect, it } from 'vitest';
import { bootstrap, compare, rates } from '../../src/shared/stats';
import { buildJobs, countPlan } from '../../src/shared/planner';
import { discord, gameTable, redactor } from '../../src/main/exporter';
import type { GameRow, JobStatus, Outcome, PlanInput } from '../../src/shared/types';
import type { ResultsData } from '../../src/shared/api';

let seq = 0;
const row = (version: 'baseline' | 'candidate', map: string, outcome: Outcome | null, status: JobStatus = 'done', side: 'A' | 'B' = 'A'): GameRow => ({ jobId: `j${seq}`, experimentId: 'e', seq: seq++, subject: version === 'baseline' ? 'b' : 'c', subjectName: version, version, opponent: 'o', opponentName: 'Opp', mapId: map, mapName: map, side, pairKey: `o|${map}|${side}`, status, outcome, rounds: 100, reason: '', seconds: 1, attempts: 1, retries: 0, reused: false, replay: true, error: null, debugA: 'unknown', debugB: 'unknown' });
const pair = (map: string, b: Outcome, c: Outcome) => [row('baseline', map, b), row('candidate', map, c)];
/** 3 gains, 1 regression, 4 unchanged wins, 2 unchanged losses */
const ten = () => [...['1', '2', '3'].flatMap(m => pair(m, 'loss', 'win')), ...pair('4', 'win', 'loss'), ...['5', '6', '7', '8'].flatMap(m => pair(m, 'win', 'win')), ...['9', '10'].flatMap(m => pair(m, 'loss', 'loss'))];

describe('pairing', () => {
  it('gives 5/10, 7/10 and +20 points for the reference fixture', () => {
    const c = compare(ten(), 'b', 'c');
    expect([c.baseline.w, c.baseline.n, c.candidate.w, c.candidate.n]).toEqual([5, 10, 7, 10]); expect(c.delta).toBeCloseTo(20, 10);
    expect([c.gained, c.lost, c.bothWon, c.bothLost, c.complete, c.planned]).toEqual([3, 1, 4, 2, 10, 10]);
  });
  it('keeps the rates when one pair fails and shows 10 of 11', () => {
    const c = compare([...ten(), row('baseline', '11', 'win'), row('candidate', '11', null, 'error')], 'b', 'c');
    expect([c.baseline.w, c.baseline.n, c.candidate.w, c.candidate.n]).toEqual([5, 10, 7, 10]); expect(c.delta).toBeCloseTo(20, 10); expect([c.complete, c.planned, c.incomplete, c.errors]).toEqual([10, 11, 1, 1]);
    expect(c.unpaired.map(g => g.mapName)).toEqual(['11']); expect(c.uneven).toContain('11');
  });
  it.each(['error', 'timeout', 'cancelled', 'interrupted', 'pending', 'running'] as const)('never scores a game that is %s', st => { const c = compare([row('baseline', 'x', 'loss'), row('candidate', 'x', null, st)], 'b', 'c'); expect([c.complete, c.delta, c.candidate.l]).toEqual([0, null, 0]); });
  it('lists draws on their own and does not count them as wins', () => { const c = compare([...pair('1', 'draw', 'win'), ...pair('2', 'win', 'draw')], 'b', 'c'); expect([c.draws, c.gained, c.lost, c.delta, c.baseline.d]).toEqual([2, 0, 0, 0, 1]); });
  it('separates game-weighted and map-weighted numbers', () => {
    const c = compare([...pair('big', 'loss', 'win'), row('baseline', 'big', 'loss', 'done', 'B'), row('candidate', 'big', 'win', 'done', 'B'), ...pair('small', 'win', 'loss')], 'b', 'c');
    expect(c.delta).toBeCloseTo(100 / 3); expect(c.equalMapDelta).toBeCloseTo(0); expect(rates(ten().filter(g => g.version === 'candidate')).rate).toBeCloseTo(70);
  });
  it('resamples whole maps, is repeatable and refuses tiny suites', () => {
    expect(bootstrap(compare(pair('1', 'loss', 'win'), 'b', 'c').pairs)).toBeNull();
    const p = compare(ten(), 'b', 'c').pairs, a = bootstrap(p)!, b = bootstrap(p)!; expect(a).toEqual(b); expect(a.maps).toBe(10); expect(a.low).toBeLessThan(20); expect(a.high).toBeGreaterThan(20); expect(a.warning).toContain('10 different maps');
    const same = compare(Array.from({ length: 9 }, (_, i) => pair(String(i), 'loss', 'win')).flat(), 'b', 'c').pairs; expect([bootstrap(same)!.low, bootstrap(same)!.high]).toEqual([100, 100]);
  });
});

const p = (o: Partial<PlanInput>): PlanInput => ({ mode: 'compare', name: '', baselines: ['b'], candidates: ['c'], opponents: ['x', 'y', 'z'], maps: Array.from({ length: 50 }, (_, i) => `m${i}`), sides: ['A', 'B'], order: 'interleave', workers: 4, retention: 'all', purpose: 'tuning', changeSummary: '', reuse: false, ...o });
describe('schedule', () => {
  it('has 600 games and 300 pairs for 50 maps, 3 opponents and both sides', () => {
    const j = buildJobs(p({})); expect(countPlan(p({}))).toEqual({ games: 600, pairs: 300 }); expect(j.length).toBe(600); expect(new Set(j.map(x => x.pairKey)).size).toBe(300);
    for (const k of new Set(j.map(x => x.pairKey))) expect(j.filter(x => x.pairKey === k).map(x => x.version).sort()).toEqual(['baseline', 'candidate']);
    expect(new Set(j.map(x => `${x.a}|${x.b}|${x.mapId}`)).size).toBe(600);
  });
  it('has 40 games and 20 pairs for 5 maps, 2 opponents and both sides', () => { const q = p({ maps: ['1', '2', '3', '4', '5'], opponents: ['x', 'y'] }); expect(countPlan(q)).toEqual({ games: 40, pairs: 20 }); expect(buildJobs(q)).toHaveLength(40); });
  it('swaps the bots with the side', () => { const j = buildJobs(p({ maps: ['m'], opponents: ['x'] })); expect(j.map(x => [x.version, x.side, x.a, x.b])).toEqual([['baseline', 'A', 'b', 'x'], ['candidate', 'A', 'c', 'x'], ['baseline', 'B', 'x', 'b'], ['candidate', 'B', 'x', 'c']]); });
  it('mixes maps but keeps the two games of a pair together', () => { const j = buildJobs(p({ maps: ['1', '2', '3', '4'], opponents: ['x'] })); for (let i = 0; i < j.length; i += 2) expect(j[i].pairKey).toBe(j[i + 1].pairKey); expect(new Set(j.slice(0, 8).map(x => x.mapId)).size).toBe(4); });
  it.each([['compare', { baselines: ['a', 'b'], candidates: ['c', 'd'] }], ['head2head', {}], ['quick', { opponents: ['x'], maps: ['1'] }], ['roundrobin', { candidates: ['1', '2', '3', '4'] }], ['calibration', { stages: [2, 4], maps: ['1', '2'] }], ['parity', { maps: ['1'], opponents: ['x'], sides: ['A'] }], ['compare', { only: ['x|m1|A', 'z|m3|B'] }]] as [PlanInput['mode'], Partial<PlanInput>][])('counts %s the way it schedules it', (mode, o) => { const q = p({ mode, ...o }); expect(buildJobs(q)).toHaveLength(countPlan(q).games); });
});

describe('export', () => {
  const data = (rows: GameRow[]): ResultsData => ({ experiment: { id: 'e', name: 'C:\\Users\\anna\\secret bot', mode: 'compare', purpose: 'tuning', status: 'done', createdAt: 0, endedAt: 0, games: rows.length, done: rows.length, errors: 0, approved: 1, starts: 1, baselines: [], candidates: [], opponents: [], maps: 1, sides: ['A', 'B'], isDemo: false, delta: null, changeSummary: 'see /home/anna/notes.txt', tookSeconds: null, engineVersion: '1' }, rows, snapshots: [], engine: null, retries: 0, message: null, holdoutMaps: [], parity: null, mapGroups: [] });
  it('takes folders and user names out', () => { const r = redactor(['D:\\bots\\mine'], false); expect(r.f('at D:\\bots\\mine\\src\\X.java and C:\\Users\\anna\\x y /home/bob/z')).not.toMatch(/anna|bob|mine/); expect(redactor([], true).f('/home/bob')).toBe('/home/bob'); });
  it('writes a summary that fits into one Discord message', () => {
    const o = { format: 'discord' as const, baseline: 'b', candidate: 'c', modelName: 'v2', author: 'me', version: '', weaknesses: '', anonymous: false, keepPaths: false, jobs: [] }, t = discord(data(ten()), o, i => i, redactor([], false).f);
    expect(t).toContain('+20 pp'); expect(t).toContain('5W 5L'); expect(t).toContain('7W 3L'); expect(t).toContain('gained 3, lost 1'); expect(t).not.toContain('anna'); expect(t.length).toBeLessThan(2000);
    expect(discord(data(Array.from({ length: 400 }, (_, i) => pair(`A very long map name ${i}`, 'win', 'loss')).flat()), o, i => i.repeat(60), x => x).length).toBeLessThan(2000);
  });
  it('writes tables that spreadsheets cannot mistake for formulas', () => { const r = row('baseline', '=cmd()', 'win'), t = gameTable(data([r]), ',', i => `a,"${i}"`, x => x); expect(t).toContain("'=cmd()"); expect(t).toContain('"a,""b"""'); });
});
