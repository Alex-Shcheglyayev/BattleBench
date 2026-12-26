import { describe, expect, it } from 'vitest';
import { buffers, decode } from '../../src/main/adapters/bc26-replay';
import { BC26, E, sees, viewerRound } from '../../src/shared/replay/types';
import { Tape, World } from '../../src/shared/replay/world';
import { divergence, Index, lastSeen, timeline, tracks, trackValue, visible } from '../../src/shared/replay/query';
import { fromFile, fromOutput, mismatch, toFile, TraceIndex, type Trace } from '../../src/shared/replay/trace';
import { defaultLimits, findFlags } from '../../src/shared/replay/flags';
import { build, markdown, type Subject } from '../../src/shared/replay/report';
import { replayFile, type Rd, type T } from '../helpers/bc26';
import { RELAY, relayLines, relayReplay } from '../helpers/relay';

const game = (rounds: Rd[]) => decode(replayFile({ a: 'one', b: 'two', map: RELAY, rounds, winner: 1 })), rd = (turns: T[], x: Partial<Rd> = {}): Rd => ({ delivered: [0, 0], bank: [0, 0], kings: [1, 1], babies: [1, 1], turns, ...x }), start = (r: number): T[] => [{ id: 8, x: 6, y: 5, hp: 600, acts: r === 1 ? [{ spawn: { id: 41, x: 4, y: 3, team: 1, type: 1 } }] : [] }, { id: 9, x: 11, y: 8, hp: 600, acts: r === 1 ? [{ spawn: { id: 55, x: 5, y: 3, team: 2, type: 1 } }] : [] }], u = (d: ReturnType<typeof game>, id: number) => d.id.indexOf(id);

describe('reading a replay', () => {
  it('reads turns, units and totals, and gives the same board after any jump', () => {
    const d = decode(relayReplay()), tape = new Tape(d), a = u(d, 41); expect(d.total).toBe(80); expect(d.winner).toBe('A'); expect(d.warnings).toEqual([]); expect(d.id.length).toBe(5); expect(structuredClone(d, { transfer: buffers(decode(relayReplay())) }).total).toBe(80); expect(d.map.walls.buffer.byteLength).toBe(140);
    expect(tape.to(Tape.after(d, 0)).life(a)).toBe('unborn'); expect(tape.to(Tape.after(d, 0)).life(u(d, 8))).toBe('alive'); expect(tape.to(Tape.after(d, 20)).load[a]).toBe(0); expect(tape.to(Tape.after(d, 21)).load[a]).toBe(25);
    for (const r of [80, 3, 61, 40, 41, 39, 1, 79]) { const j = tape.to(Tape.after(d, r)), s = new Tape(d).to(Tape.after(d, r)), fresh = new World(d); while (fresh.at < Tape.after(d, r).row) fresh.step(); expect([...j.x]).toEqual([...fresh.x]); expect([...j.y]).toEqual([...s.y]); expect([...j.hp]).toEqual([...s.hp]); }
  });
  it('names rounds like the official viewer', () => { expect(viewerRound(0, false)).toBe(1); expect(viewerRound(0, true)).toBe(2); expect(viewerRound(-1, true)).toBe(1); });
  it('follows picking up, carrying, throwing, landing and death', () => {
    const d = game([rd(start(1)), rd([...start(2), { id: 41, x: 4, y: 3, hp: 100, acts: [{ u: [E.grab, 55] }] }]), rd([...start(3), { id: 41, x: 4, y: 4, hp: 100 }, { id: 55, x: 4, y: 4, hp: 80 }]), rd([...start(4), { id: 41, x: 4, y: 4, hp: 100, acts: [{ uu: [E.throw, 55, 4 + 14 * 7] }] }]), rd([...start(5), { id: 41, x: 4, y: 4, hp: 100 }, { id: 55, x: 4, y: 7, hp: 60, acts: [{ u: [E.grab, 55] }] }]), rd(start(6), { died: [55] })]), t = new Tape(d), b = u(d, 55), life = (r: number) => t.to(Tape.after(d, r)).life(b);
    expect([1, 2, 3, 4, 5, 6].map(life)).toEqual(['alive', 'carried', 'carried', 'flying', 'alive', 'dead']); const w = t.to(Tape.after(d, 3)); expect(w.carrier[b]).toBe(u(d, 41)); expect(w.cargo[u(d, 41)]).toBe(b); expect([w.x[b], w.y[b]]).toEqual([4, 4]); expect(visible(d, BC26, w, u(d, 8))).not.toContain(b);
    const l = timeline(d, new Index(d), t, b).map(e => e.text); expect(l).toContain('Picked up by enemy 41'); expect(l.some(x => x.startsWith('Thrown by enemy 41'))).toBe(true);
  });
  it('knows new kings and what they were made from', () => {
    const d = game([rd(start(1)), rd([...start(2), { id: 41, x: 4, y: 3, hp: 300, acts: [{ up: true }] }]), rd([...start(3), { id: 41, x: 4, y: 3, hp: 290 }])]), t = new Tape(d); expect(t.to(Tape.after(d, 1)).kind[u(d, 41)]).toBe(1); expect(t.to(Tape.after(d, 2)).kind[u(d, 41)]).toBe(2); expect(t.to(Tape.after(d, 3)).on(5 + 14 * 4, BC26)).toContain(u(d, 41)); expect(t.to(Tape.after(d, 1)).kind[u(d, 41)]).toBe(1);
  });
  it('keeps the traps of both teams on one tile apart', () => {
    const at = 3 + 14 * 3, d = game([rd([{ id: 8, x: 6, y: 5, hp: 600, acts: [{ trap: [E.placeTrap, at, 1, true] }] }, { id: 9, x: 11, y: 8, hp: 600, acts: [{ trap: [E.placeTrap, at, 2, false] }] }])]); expect(new Tape(d).to(Tape.after(d, 1)).trap[at]).toBe(1 | 2 << 2);
  });
  it('says plainly what is wrong with a damaged file', () => {
    const f = relayReplay(); expect(() => decode(f.slice(0, f.length >> 1))).toThrow(/cut off|damaged/); expect(() => decode(new Uint8Array(50).fill(7))).toThrow(/not a/); expect(decode(replayFile({ a: 'a', b: 'b', map: RELAY, rounds: [rd(start(1))], winner: 1, footer: false })).warnings.join()).toMatch(/no official result/);
  });
});

describe('what a unit could see', () => {
  it('uses the cone, the range and the middle of large units', () => {
    expect(sees(BC26, 1, 5, 5, 7, 5, 9)).toBe(true); expect(sees(BC26, 1, 5, 5, 7, 5, 10)).toBe(false); expect(sees(BC26, 1, 5, 5, 7, 5, 4)).toBe(false); expect(sees(BC26, 1, 5, 5, 7, 7, 7)).toBe(true); expect(sees(BC26, 1, 5, 5, 7, 8, 7)).toBe(false); expect(sees(BC26, 2, 5, 5, 7, 5, 0)).toBe(true); expect(sees(BC26, 1, 5, 5, 7, 5, 5)).toBe(true);
  });
  it('never uses the future: the last sighting stays where it was', () => {
    const d = decode(relayReplay()), me = u(d, 41), foe = u(d, 55), before = lastSeen(d, BC26, Tape.after(d, 64), { unit: me }), after = lastSeen(d, BC26, Tape.after(d, 72), { unit: me }); expect(before.some(s => s.unit === foe && s.round > 64)).toBe(false); expect(after.find(s => s.unit === foe)).toMatchObject({ x: 2, y: 7 }); expect(after.find(s => s.unit === foe)!.round).toBeLessThanOrEqual(72);
  });
});

describe('following information back', () => {
  const d = decode(relayReplay()), of = (lines: string[]) => new TraceIndex(fromOutput(lines.join('\n'), d, 'test')!, d, BC26), goal = (t: TraceIndex) => t.unit.get(93)!.find(e => e.t === 'target')!;
  it('shows the whole way: seen by 41, squeaked, read by king 8, slot 4, read by 93, used', () => {
    const t = of(relayLines), c = t.chain(goal(t)); expect(c.map(s => `${s.e?.u}@${s.e?.r} ${s.e?.t}`)).toEqual(['93@75 target', '93@72 read', '8@71 write', '8@71 read', '41@70 send', '41@70 sense']); expect(c.every(s => s.link !== 'broken' && s.link !== 'ambiguous')).toBe(true); expect(c[1].age).toBe(3); expect(c.at(-1)!.age).toBe(5); expect(c[2]).toMatchObject({ link: 'order', e: { raw: 711 } });
  });
  it('breaks exactly where a record is missing', () => { for (const [gone, left] of [[1, 4], [3, 2], [0, 5]] as const) { const t = of(relayLines.filter((_, i) => i !== gone)), c = t.chain(goal(t)); expect(c.at(-1)!.e).toBeNull(); expect(c.at(-1)!.link).toBe('broken'); expect(c.length - 1).toBe(left); } });
  it('keeps the right writer when the slot is overwritten later', () => {
    const over = [...relayLines.slice(0, 5), '[A: #8@74] @bb1|0|write|ch=array|i=4|raw=999', ...relayLines.slice(5)], t = of(over), c = t.chain(goal(t)); expect(c[2].e).toMatchObject({ u: 8, r: 71, raw: 711 }); expect(c[0].note).toMatch(/overwritten by unit 8 in round 74/);
    const early = [...relayLines.slice(0, 4), '[A: #8@71] @bb1|2|write|ch=array|i=4|raw=999', ...relayLines.slice(4)], x = of(early).chain(goal(of(early))); expect(x.at(-1)!.link).toBe('ambiguous');
  });
  it('takes a trace only for the game it was recorded in, and says when it is not complete', () => {
    const t = fromOutput(relayLines.join('\n'), d, 'test')!; expect(mismatch(fromFile(toFile(t)), d)).toEqual([]); const other = decode(relayReplay({ late: true })); expect(mismatch(t, other)[0]).toMatch(/another run/); expect(() => fromFile('hello')).toThrow(/not a trace/);
    const cut = fromOutput([...relayLines, '[output truncated due to team output limit]'].join('\n'), d, 'test')!; expect(cut.head.cut).toBe(true); const i = new TraceIndex(cut, d, BC26); expect(i.chain(goal(i)).at(-1)!.link).toBe('ambiguous'); expect(fromOutput('[A: #41@70] @bb1|x|broken\nhello', d, 'x')).toBeNull();
  });
});

describe('comparing, finding and copying', () => {
  it('finds the first turn in which two games differ', () => { const a = decode(relayReplay()), b = decode(relayReplay({ late: true })); expect(divergence(a, decode(relayReplay()))).toBeNull(); expect(divergence(a, b)).toMatchObject({ round: 75 }); expect(divergence(a, decode(relayReplay({ rounds: 60 })))).toMatchObject({ round: 60, what: 'one game ends here' }); });
  it('flags follow their limits', () => {
    const d = game([rd(start(1)), ...Array.from({ length: 30 }, (_, i) => rd([...start(2), { id: 41, x: i % 2 ? 4 : 3, y: 3, hp: 100 }, { id: 55, x: 13, y: 0, hp: 100 }]))]), run = (l = defaultLimits()) => findFlags(d, BC26, new Index(d), l); expect(run().some(f => f.kind === 'oscillate' && f.unit === u(d, 41))).toBe(true); const l = defaultLimits(); l.oscillate.turns = 40; expect(run(l).some(f => f.kind === 'oscillate')).toBe(false); expect(run().every(f => f.evidence.length > 0 && f.why.length > 0)).toBe(true);
  });
  it('writes a report with everything needed, without paths, and names what is not known', () => {
    const d = decode(relayReplay()), ix = new Index(d), t: Trace = fromOutput(relayLines.join('\n'), d, 'test')!, s = (trace: Trace | null): Subject => ({ d, R: BC26, ix, tracks: tracks(d, ix), trace, names: ['Relay bot', 'Quiet bot'], hashes: ['abcdef0123', ''], debug: [false, false], mine: 'A', engine: '1.2.4', marks: [{ round: 72, unit: 93, text: 'reads late', tags: ['comms'] }, { round: 5, unit: null, text: 'far away', tags: [] }], notes: 'my notes', tags: [], flags: [] });
    const r = build(s(t), { round: 72, span: 5, unit: null, notes: true, events: 100 }), m = markdown(r); expect(r.window).toEqual([67, 77]); expect(m).toContain('Relay bot (build abcdef0)'); expect(m).toContain('reads late #comms'); expect(m).not.toContain('far away'); expect(m).toContain('seed 5'); expect(m).toMatch(/72, unit 93, read: .*raw=711/); expect(JSON.stringify(r)).not.toMatch(/[A-Z]:\\|\/home\/|\/tmp\//);
    const bare = markdown(build(s(null), { round: 72, span: 5, unit: u(d, 93), notes: false, events: 100 })); expect(bare).toMatch(/there is no bot trace/); expect(bare).not.toContain('my notes'); expect(bare).toContain('health: 100'); expect(trackValue(d, tracks(d, ix), 'delivered', 0, 79)).toBe(80);
  });
});
