import { expect, it } from 'vitest';
import { family } from '../../src/shared/lanes';
import { varied } from '../../src/shared/varied';
import type { BotEntry, MapEntry, Tree } from '../../src/shared/types';

const bot = (id: string, o: Partial<BotEntry> = {}): BotEntry => ({ id, package: id, displayName: id, label: null, kind: 'source', root: 'src', absRoot: '', language: 'java', debug: 'competition', debugReason: '', contentHash: 'h' + id, files: 1, modified: 0, snapshotId: null, problems: [], ...o });
const tree: Tree = { lanes: [{ id: 'eco', name: 'Eco', color: 'green', pos: 0 }, { id: 'mix', name: 'Mix', color: 'gold', pos: 1 }], versions: [], places: { top: { laneId: null, parent: null, original: true }, b: { laneId: 'mix', parent: 'c', original: false }, c: { laneId: 'mix', parent: 'top', original: false }, a: { laneId: 'mix', parent: 'b', original: false }, gone: { laneId: 'lost', parent: null, original: false } } };

it('puts a version below the one it was built on and a debug build on the card of its clean twin', () => {
  const m = family([bot('a'), bot('a_debug', { debug: 'debug' }), bot('b'), bot('c'), bot('top'), bot('gone'), bot('new'), bot('x_debug'), bot('r10', { kind: 'classes', displayName: '#10 (x)' }), bot('r2', { kind: 'classes', displayName: '#2 (y)' }), bot('r?', { kind: 'classes', displayName: '#? (z)' })], tree);
  expect(m.tops.map(c => c.id)).toEqual(['top']); expect(m.lanes.map(l => l.cards.map(c => c.id))).toEqual([[], ['c', 'b', 'a']]); expect(m.lanes[1].cards[2].builds.map(b => b.id)).toEqual(['a', 'a_debug']);
  expect(m.loose.map(c => c.id)).toEqual(['gone', 'new', 'x_debug']); expect(m.rivals.map(c => c.name)).toEqual(['#2 (y)', '#10 (x)', '#? (z)']);
});
it('survives parents that point at each other', () => { const t = { ...tree, places: { a: { laneId: 'eco', parent: 'b', original: false }, b: { laneId: 'eco', parent: 'a', original: false } } }; expect(family([bot('a'), bot('b')], t).lanes[0].cards).toHaveLength(2); });
it('hides a saved copy that is identical to a bot of the project, and shows it once the project moved on', () => {
  const v = { id: 'v1', name: 'Saved', laneId: 'eco', parentId: null, parentState: 'unknown', draft: null, author: '', date: '2026-01-01', notes: '', collapsed: false, best: false, builds: [{ id: 's', botId: 'sv', kind: 'clean' }] } as never, t: Tree = { ...tree, versions: [v] };
  expect(family([bot('a'), bot('sv', { kind: 'saved', contentHash: 'ha' })], t).lanes[0].cards).toEqual([]); expect(family([bot('a'), bot('sv', { kind: 'saved', contentHash: 'old' })], t).lanes[0].cards.map(c => c.name)).toEqual(['Saved']);
});
it('draws one map from each size group and other maps the next time', () => {
  const maps = Array.from({ length: 60 }, (_, i) => ({ id: 'm' + i, name: 'm' + i, width: 20 + i % 10 * 4, height: 20, problem: i === 3 ? 'broken' : null }) as MapEntry), hold = [{ id: 'g', kind: 'maps' as const, name: 'H', members: ['m9', 'm19'], holdout: true }], w = (i: string) => maps.find(m => m.id === i)!.width;
  let last: string[] = []; for (let k = 0; k < 40; k++) { const l = varied(maps, hold as never, 5, last), ws = l.map(w); expect(new Set(l).size).toBe(5); expect(new Set(ws).size).toBe(5); expect(ws).toEqual([...ws].sort((a, b) => a - b)); expect(ws[0]).toBeLessThan(28); expect(ws[4]).toBeGreaterThan(48); expect(l.some(i => last.includes(i) || ['m3', 'm9', 'm19'].includes(i))).toBe(false); last = l; }
  expect(varied(maps.slice(0, 3), [], 5)).toHaveLength(3); expect(new Set(varied(maps.map(m => ({ ...m, width: 30 })), [], 5)).size).toBe(5);
});
