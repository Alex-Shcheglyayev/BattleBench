import type { Db, Row } from './db';
import type { BotEntry, Side, Tree } from '../shared/types';
import { cellKey, type Build, type Cell, type Manifest, type Suite } from '../shared/bench';
import { family } from '../shared/lanes';

/** Suites, the pinned champion, and which stored games may count for a suite. */
export class Bench {
  constructor(private db: Db) {}
  private suite = (r: Row): Suite => ({ id: r.id, name: r.name, createdAt: r.created_at, hidden: !!r.hidden, opened: r.opened, manifest: JSON.parse(r.manifest) });
  list(project: string): Suite[] { return this.db.all('SELECT * FROM suites WHERE project_id=? ORDER BY created_at DESC', project).map(this.suite); }
  get(id: string): Suite | null { const r = this.db.get('SELECT * FROM suites WHERE id=?', id); return r ? this.suite(r) : null; }
  add(project: string, id: string, name: string, m: Manifest) { this.db.insert('suites', { id, project_id: project, name, manifest: JSON.stringify(m), created_at: Date.now() }); }
  edit(id: string, x: { name?: string; hidden?: boolean }) { if (x.name) this.db.run('UPDATE suites SET name=? WHERE id=?', x.name, id); if (x.hidden !== undefined) this.db.run('UPDATE suites SET hidden=? WHERE id=?', x.hidden ? 1 : 0, id); }
  /** a holdout wears out by being looked at: every look at new results is counted */
  look(s: Suite, games: number) { if (s.manifest.purpose !== 'holdout' || !games) return s.opened; const r = this.db.get('SELECT opened, seen_games FROM suites WHERE id=?', s.id)!; if (r.seen_games === games) return r.opened as number; this.db.run('UPDATE suites SET opened=opened+1, seen_games=? WHERE id=?', games, s.id); return r.opened + 1; }
  champions(project: string): { snapshot: string | null; name: string | null; note: string; at: number }[] { return this.db.all('SELECT c.*, s.name FROM champions c LEFT JOIN snapshots s ON s.id=c.snapshot_id WHERE project_id=? ORDER BY c.id DESC', project).map(r => ({ snapshot: r.snapshot_id, name: r.name, note: r.note, at: r.at })); }
  pin(project: string, snapshot: string | null, note: string) { if (snapshot && !this.db.get('SELECT 1 FROM snapshots WHERE id=?', snapshot)) throw new Error('This build is not stored. Test it first.'); this.db.insert('champions', { project_id: project, snapshot_id: snapshot, note, at: Date.now() }); }

  /**
   * Every build with its games on this suite. A game counts once for each exact set of inputs, however often it was planned, reused or tried,
   * and only with an official result, the engine of the suite, and the same purpose. What does not count is counted as such.
   */
  builds(s: Suite, bots: BotEntry[], tree: Tree, demo: boolean): Build[] {
    const m = s.manifest, panel = new Set(m.opponents.map(o => o.snapshot)), maps = new Set(m.maps.map(x => x.id)), snaps = new Map(this.db.all('SELECT * FROM snapshots WHERE is_demo=?', demo ? 1 : 0).map(r => [r.id as string, r])), marks = (n: number) => Array(n).fill('?').join(',');
    const rows = this.db.all(`SELECT j.id, j.experiment_id, j.a, j.b, j.map_id, j.status, j.runner, j.result_attempt, e.purpose, e.mode, e.engine_id, e.created_at, r.winner, r.rounds, r.reason, r.replay, r.ended_at FROM jobs j JOIN experiments e ON e.id=j.experiment_id LEFT JOIN attempts r ON r.id=j.result_attempt WHERE e.is_demo=? AND j.map_id IN (${marks(maps.size)}) AND (j.a IN (${marks(panel.size)}) OR j.b IN (${marks(panel.size)})) ORDER BY e.created_at, j.seq`, demo ? 1 : 0, ...maps, ...panel, ...panel);
    const got = new Map<string, Map<string, Cell[]>>(), out = new Map<string, Map<string, Set<string>>>(), skip = (b: string, why: string, key: string) => { const x = out.get(b) ?? new Map<string, Set<string>>(); out.set(b, x); const l = x.get(why) ?? new Set<string>(); x.set(why, l); l.add(key); };
    for (const r of rows) for (const side of ['A', 'B'] as Side[]) {
      const me = side === 'A' ? r.a : r.b, foe = side === 'A' ? r.b : r.a, key = cellKey(foe, r.map_id, side); if (!panel.has(foe) || panel.has(me) || !m.sides.includes(side)) continue; if (['pending', 'running'].includes(r.status)) continue;
      if (r.engine_id !== m.engine) { skip(me, 'another engine or Java version', key); continue; } if (r.runner !== m.runner || ['calibration', 'parity'].includes(r.mode)) { skip(me, 'speed tests and runner checks', r.id); continue; } if (r.purpose !== m.purpose) { skip(me, m.purpose === 'holdout' ? 'played for tuning' : 'played as a holdout check', key); continue; }
      if (r.status !== 'done' || !r.winner) { skip(me, r.status === 'timeout' ? 'stopped by the time limit' : r.status === 'cancelled' ? 'cancelled' : 'crashed or without a result', key); continue; }
      const c = got.get(me) ?? new Map<string, Cell[]>(); got.set(me, c); c.set(key, [...(c.get(key) ?? []), { o: foe, m: r.map_id, s: side, out: r.winner === side ? 'w' : r.winner === 'A' || r.winner === 'B' ? 'l' : 'd', rounds: r.rounds ?? 0, reason: r.reason ?? '', job: r.id, exp: r.experiment_id, at: r.ended_at ?? r.created_at, replay: !!r.replay }]);
    }
    const cards = family(bots, tree).all, cardOf = new Map(cards.flatMap(c => c.builds.map(b => [b.id, c] as const))), byCard = new Map(cards.map(c => [c.id, c])), botOf = (x: Row) => bots.find(b => b.contentHash === x.source_hash && b.package === x.package && b.kind !== 'saved') ?? bots.find(b => b.snapshotId === x.id) ?? bots.find(b => b.contentHash === x.source_hash && b.package === x.package) ?? bots.find(b => b.id === x.bot_id) ?? null, isNow = (b: BotEntry | null, x: Row) => !!b && (b.snapshotId === x.id || b.contentHash === x.source_hash && b.package === x.package), owner = (b: BotEntry | null) => b?.info?.owner ?? (b ? b.kind === 'classes' ? 'reference' as const : 'mine' as const : null);
    const list: Build[] = [], seen = new Set<string>();
    for (const [id, cells] of new Map([...got, ...[...out.keys()].filter(k => !got.has(k)).map(k => [k, new Map<string, Cell[]>()] as const)])) {
      const x = snaps.get(id); if (!x) continue; const b = botOf(x), now = isNow(b, x), conflicts: Build['conflicts'] = [], ok: Cell[] = []; for (const [, l] of cells) if (l.some(c => c.out !== l[0].out || c.rounds !== l[0].rounds)) conflicts.push({ o: l[0].o, m: l[0].m, s: l[0].s }); else ok.push(l.find(c => c.replay) ?? l[0]);
      const have = new Set(ok.map(c => cellKey(c.o, c.m, c.s))), why = [...(out.get(id) ?? [])].map(([w, k]) => ({ why: w, n: [...k].filter(i => !have.has(i)).length })).filter(w => w.n > 0); if (conflicts.length) why.push({ why: 'the same game ended in different ways', n: conflicts.length }); if (now && b) seen.add(b.id);
      list.push({ snapshot: id, botId: b?.id ?? null, name: (now ? b!.displayName : `${b?.displayName ?? x.name}, earlier`), package: x.package, hash: x.source_hash, debug: now ? b!.debug : x.debug, owner: owner(b), family: b?.info?.family ?? null, notes: now ? b!.info?.notes ?? '' : '', parent: null, parentName: null, current: now, available: !x.removed_at, createdAt: x.created_at, lastRun: ok.length ? Math.max(...ok.map(c => c.at)) : null, cells: ok, out: why, conflicts });
    }
    for (const b of bots) if (b.kind !== 'saved' && !b.info?.hidden && !b.problems.length && !seen.has(b.id) && !m.opponents.some(o => o.hash === b.contentHash && o.package === b.package)) list.push({ snapshot: `bot-${b.id}`, botId: b.id, name: b.displayName, package: b.package, hash: b.contentHash, debug: b.debug, owner: owner(b), family: b.info?.family ?? null, notes: b.info?.notes ?? '', parent: null, parentName: null, current: true, available: true, createdAt: b.modified, lastRun: null, cells: [], out: [], conflicts: [] });
    // the version it was built on: the build of the same kind of the card above it; for an older content of a bot, nothing is assumed
    for (const x of list) { const c = x.current && x.botId ? cardOf.get(x.botId) : null, up = c?.parent ? byCard.get(c.parent) ?? null : null; if (!up) continue; const b = up.builds.find(p => (p.debug === 'debug') === (x.debug === 'debug')) ?? up.builds[0], s2 = list.find(y => y.current && y.botId === b.id) ?? list.find(y => y.hash === b.contentHash && y.package === b.package); x.parentName = up.name; x.parent = s2?.snapshot ?? null; }
    return list;
  }
  /** games of the user's own builds against each other, kept apart from every score */
  duels(ids: string[], demo: boolean) {
    const mine = new Set(ids), o = new Map<string, { a: string; b: string; w: number; l: number; d: number }>(), seen = new Set<string>(); if (mine.size < 2) return [];
    for (const r of this.db.all("SELECT j.a, j.b, j.spec_key, r.winner FROM jobs j JOIN experiments e ON e.id=j.experiment_id JOIN attempts r ON r.id=j.result_attempt WHERE j.status='done' AND e.is_demo=? AND e.mode NOT IN ('calibration','parity')", demo ? 1 : 0)) { if (!mine.has(r.a) || !mine.has(r.b) || r.a === r.b || seen.has(r.spec_key)) continue; seen.add(r.spec_key); const [x, y] = [r.a as string, r.b as string].sort(), k = `${x}|${y}`, t = o.get(k) ?? { a: x, b: y, w: 0, l: 0, d: 0 }; const won = r.winner === 'A' ? r.a : r.winner === 'B' ? r.b : null; if (!won) t.d++; else if (won === x) t.w++; else t.l++; o.set(k, t); }
    return [...o.values()];
  }
}
