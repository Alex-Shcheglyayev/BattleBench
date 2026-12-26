import { describe, expect, it } from 'vitest';
import { decode } from '../../src/main/adapters/bc26-replay';
import { BC26 } from '../../src/shared/replay/types';
import { Tape } from '../../src/shared/replay/world';
import { Index } from '../../src/shared/replay/query';
import { currentOrder, ordersOf, splitLabel, stepPath } from '../../src/shared/replay/orders';
import { factsOf, flagSigns } from '../../src/shared/replay/facts';
import { median, spots, type BotGame } from '../../src/shared/weak';
import { replayFile, type Rd, type T } from '../helpers/bc26';
import { RELAY, relayReplay } from '../helpers/relay';

const game = (rounds: Rd[], winner: 1 | 2 = 1) => decode(replayFile({ a: 'one', b: 'two', map: RELAY, rounds, winner })), rd = (turns: T[], x: Partial<Rd> = {}): Rd => ({ delivered: [0, 0], bank: [50, 50], kings: [1, 1], babies: [1, 1], turns, ...x });
const kings = (r: number, hp = 600): T[] => [{ id: 8, x: 6, y: 5, hp: 600, acts: r === 1 ? [{ spawn: { id: 41, x: 4, y: 3, team: 1, type: 1 } }] : [] }, { id: 9, x: 11, y: 8, hp, acts: [] }];

describe('orders', () => {
  it('takes a label apart: step, reason, what was turned down, goal', () => {
    expect(splitLabel('MOVE | route 7 to (5,59) | ECON w0 to (11,54) | bc look4 shared9')).toEqual({ step: 'MOVE', why: 'route 7 to (5,59)', not: '', goal: 'ECON w0 to (11,54)', more: [] });
    expect(splitLabel('DEFEND | at post 3 | not: fight, too few | GUARD K0 to (4, 54) | alarms 1')).toEqual({ step: 'DEFEND', why: 'at post 3', not: 'fight, too few', goal: 'GUARD K0 to (4, 54)', more: ['alarms 1'] }); expect(splitLabel('waiting')).toEqual({ step: 'waiting', why: '', not: '', goal: null, more: [] });
  });
  it('puts turns with one goal into one block, whatever counts up in the text, and starts a new one for a new target', () => {
    const says = (r: number) => r < 4 ? `MOVE | route ${9 - r} | SCOUT ${r} to (9,3)` : r < 6 ? `WAIT | taken | SCOUT ${r} to (9,3)` : `MOVE | route 1 | HOME to (1,1)`, d = game(Array.from({ length: 8 }, (_, i) => { const r = i + 1; return rd([...kings(r), ...(r > 1 ? [{ id: 41, x: r < 4 ? 2 + r : 5, y: 3, hp: 100, acts: [{ label: says(r) }] } as T] : [])]); }));
    const o = ordersOf(d, new Index(d), new Tape(d), d.id.indexOf(41)); expect(o.said).toBe(true); expect(o.list.map(b => [b.title.replace(/ \d+/, ''), b.from, b.to, b.turns])).toEqual([['SCOUT to (9,3)', 2, 5, 4], ['HOME to (1,1)', 6, 8, 3]]); expect(o.list[0].steps.map(s => [s.key, s.turns.length, stepPath(s)])).toEqual([['MOVE', 2, 'E'], ['WAIT', 2, '']]); expect(o.list[0].tile).toBe(9 + 3 * RELAY.w);
    expect(currentOrder(o, 0)).toEqual({ order: -1, step: -1 }); expect(currentOrder(o, Tape.after(d, 5).row)).toEqual({ order: 0, step: 1 }); expect(currentOrder(o, Tape.after(d, 8).row)).toEqual({ order: 1, step: 0 });
  });
  it('works out blocks for a bot that says nothing, and loses no turn', () => {
    const d = game(Array.from({ length: 14 }, (_, i) => { const r = i + 1; return rd([...kings(r), ...(r > 1 ? [{ id: 41, x: Math.min(8, 3 + r), y: 3, hp: 100, acts: [] } as T] : [])]); })), o = ordersOf(d, new Index(d), new Tape(d), d.id.indexOf(41)); expect(o.said).toBe(false); expect(o.list[0]).toMatchObject({ title: 'Walking to 8, 3', path: 'E×4' }); expect(o.list.at(-1)!.title).toBe('Standing still');
    const e = decode(relayReplay()), ix = new Index(e), t = new Tape(e); for (let u = 0; u < e.id.length; u++) expect(ordersOf(e, ix, t, u).list.reduce((a, b) => a + b.steps.reduce((c, s) => c + s.turns.length, 0), 0)).toBe(e.unitOff[u + 1] - e.unitOff[u]);
  });
});

describe('signs of a lost game', () => {
  it('tells a bitten king from a hungry one, from the right side', () => {
    const bitten = game(Array.from({ length: 60 }, (_, i) => { const r = i + 1, l = kings(r, Math.max(0, 600 - 10 * r)); if (r > 1) l.push({ id: 41, x: 9, y: 8, hp: 100, acts: [...(r > 30 ? [{ attack: 9 }] : []), ...(r === 60 ? [{ die: 9 }] : [])] }); return rd(r === 60 ? l.filter(t => t.id !== 9) : l, r === 60 ? { kings: [1, 0] } : {}); })), f = factsOf(bitten, BC26, new Index(bitten)); expect(f.signs[1].map(s => s.id)).toEqual(expect.arrayContaining(['endRats', 'early', 'noReach'])); expect(f.signs[1].find(s => s.id === 'early')!.round).toBe(31); expect(f.signs[0].map(s => s.id)).not.toContain('noReach'); expect(f.signs[0].some(s => s.id.startsWith('end'))).toBe(false);
    const hungry = game(Array.from({ length: 60 }, (_, i) => { const r = i + 1, l = kings(r); if (r === 60) l[0].acts = [{ die: 9 }]; return rd(r === 60 ? l.slice(0, 1) : l, { bank: [50, 0], ...(r === 60 ? { kings: [1, 0] as [number, number] } : {}) }); })), g = factsOf(hungry, BC26, new Index(hungry)); expect(g.signs[1].map(s => s.id)).toEqual(expect.arrayContaining(['endHunger', 'poor'])); expect(g.signs[0].map(s => s.id)).not.toContain('poor');
  });
  it('counts a pattern once for each game', () => { const F = (side: number, from: number) => ({ kind: 'idle', side, unit: 3, from, to: from, row: 0, why: 'x', evidence: [] }); expect(flagSigns([F(0, 5), F(0, 9), F(1, 2)], 0)).toEqual([{ id: 'f:idle', round: 5, unit: 3, text: 'x (2 times in this game)' }]); });
});

describe('weak spots', () => {
  const g = (map: string, foe: string, w: boolean, rounds = 300): BotGame => ({ foe, map, side: 'A', o: w ? 'win' : 'loss', rounds, job: null, replay: false, build: 'now' });
  it('does not blame a map for a strong opponent', () => { const l = [...Array.from({ length: 10 }, (_, i) => g(i < 5 ? 'Hard' : 'Other', 'Strong', false)), ...Array.from({ length: 10 }, () => g('Other', 'Weak', true))], s = spots(l, x => x.map, x => x.foe); expect(s.find(x => x.key === 'Hard')).toMatchObject({ n: 5, w: 0, missing: 0, solid: false }); });
  it('finds the map that costs wins against the same opponent', () => { const l = [...Array.from({ length: 12 }, () => g('Bad', 'X', false, 120)), ...Array.from({ length: 36 }, (_, i) => g('M' + i % 3, 'X', true))], s = spots(l, x => x.map, x => x.foe); expect(s[0]).toMatchObject({ key: 'Bad', w: 0, n: 12, missing: 9, solid: true, lossRound: 120 }); expect(median([])).toBeNull(); expect(spots([], x => x.map, x => x.foe)).toEqual([]); });
});
