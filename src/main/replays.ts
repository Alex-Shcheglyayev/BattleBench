import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Db, Row } from './db';
import type { Trace } from '../shared/replay/trace';
import { fromFile, mismatch } from '../shared/replay/trace';
import type { ReplayDoc } from '../shared/replay/types';
import type { Flag, Limits } from '../shared/replay/flags';
import type { Study } from './read';
import type { ImportedReplay, Mark, OpenReplay, ReplayRef } from '../shared/types';
import { sha, short } from './files';

export const ANALYSIS = 1;
export interface ReplayReader { open(season: string, file: string, o: { log?: string; trace?: string; engine: string }): Promise<{ doc: ReplayDoc; trace: Trace | null; traceNotes: string[] }>; flags(season: string, file: string, o: { limits: Limits; log?: string; trace?: string; engine: string }): Promise<Flag[]>; study(season: string, file: string, o: { limits: Limits; log?: string; trace?: string; engine: string }): Promise<Study>; same(season: string, a: string, b: string): Promise<{ round: number; what: string } | null> }
/** where a replay lies and what is known about it */
export interface Located { file: string; season: string; log?: string; engine: string; attempt?: Row; names: [string, string]; hashes: [string, string]; mine: 'A' | 'B' | null; debug: [boolean, boolean]; job: Row | null }

/** Opening, importing and annotating replays. Original files are only read. What is worked out from them lies in `derived` and can be deleted at any time. */
export class Replays {
  constructor(private db: Db, private root: string, private read: ReplayReader) {}
  file(digest: string) { return path.join(this.root, 'replays', `${digest}.bc26`); }
  private traceFile(digest: string) { const f = path.join(this.root, 'replays', `${digest}.trace.jsonl`); return fs.existsSync(f) ? f : undefined; }
  imported(): ImportedReplay[] { return this.db.all('SELECT * FROM replays ORDER BY imported_at DESC').map(r => ({ digest: r.digest, name: r.name, map: r.map, a: r.a, b: r.b, winner: r.winner, rounds: r.rounds, importedAt: r.imported_at, missing: !fs.existsSync(this.file(r.digest)) })); }
  async import(files: string[], season: string): Promise<string[]> {
    const out: string[] = []; fs.mkdirSync(path.join(this.root, 'replays'), { recursive: true });
    for (const f of files) { let d: ReplayDoc; try { d = (await this.read.open(season, f, { engine: '' })).doc; } catch (e) { throw new Error(`${path.basename(f)}: ${e instanceof Error ? e.message : e}`); } if (!fs.existsSync(this.file(d.digest))) { const t = this.file(d.digest) + '.part'; fs.copyFileSync(f, t); fs.renameSync(t, this.file(d.digest)); } this.db.run('INSERT INTO replays(digest,name,map,a,b,winner,rounds,imported_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(digest) DO UPDATE SET name=excluded.name', d.digest, path.basename(f), d.map.name, d.teams[0].package, d.teams[1].package, d.winner, d.total, Date.now()); out.push(d.digest); } return out;
  }
  remove(digest: string) { this.db.run('DELETE FROM replays WHERE digest=?', digest); fs.rmSync(this.file(digest), { force: true }); }
  async open(ref: ReplayRef, at: Located): Promise<OpenReplay> {
    const known = at.attempt?.digest as string | undefined ?? (ref.import || undefined), r = await this.read.open(at.season, at.file, { log: at.log, engine: at.engine, trace: known && this.traceFile(known) }), d = r.doc, warn: string[] = []; if (known && known !== d.digest) warn.push('This file is not the one that was recorded with the result. It was changed or replaced since.'); if (at.attempt && !at.attempt.digest) this.db.run('UPDATE attempts SET digest=? WHERE id=?', d.digest, at.attempt.id);
    return { ref, doc: d, trace: r.trace, traceNotes: r.traceNotes, warnings: [...warn, ...d.warnings], names: at.names, hashes: at.hashes, mine: at.mine, debug: at.debug, experimentId: at.job?.experiment_id ?? null, engine: at.engine, marks: this.marks(d.digest), ...this.note(d.digest) };
  }
  async flags(at: Located, digest: string | undefined, limits: Limits): Promise<Flag[]> { return this.kept('', at, digest, limits, x => this.read.flags(at.season, at.file, x)); }
  async study(at: Located, digest: string | undefined, limits: Limits): Promise<Study> { return this.kept('study-', at, digest, limits, x => this.read.study(at.season, at.file, x)); }
  /** Worked out once for a file and a set of limits, then read from `derived`. */
  private async kept<T>(kind: string, at: Located, digest: string | undefined, limits: Limits, make: (x: { limits: Limits; log?: string; trace?: string; engine: string }) => Promise<T>): Promise<T> {
    const trace = digest && this.traceFile(digest), key = short(sha(JSON.stringify(limits), String(ANALYSIS), trace ? sha(fs.readFileSync(trace)) : '')), f = digest && path.join(this.root, 'derived', `${digest}-${kind}${key}.json`); if (f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { /* not there, or damaged: made again */ } }
    const l = await make({ limits, log: at.log, engine: at.engine, trace: trace || undefined }); if (f) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.part', JSON.stringify(l)); fs.renameSync(f + '.part', f); this.trim(); } return l;
  }
  same(season: string, a: string, b: string) { return this.read.same(season, a, b); }
  /** keeps the derived files small; the oldest go first */
  private trim(max = 200e6) { const dir = path.join(this.root, 'derived'), l = fs.readdirSync(dir).map(n => { const s = fs.statSync(path.join(dir, n)); return { n, b: s.size, t: s.mtimeMs }; }).sort((a, b) => b.t - a.t); let sum = 0; for (const x of l) if ((sum += x.b) > max) fs.rmSync(path.join(dir, x.n), { force: true }); }
  clearDerived() { fs.rmSync(path.join(this.root, 'derived'), { recursive: true, force: true }); }
  /** Takes a trace only when it was recorded in exactly this game. */
  attach(d: ReplayDoc, file: string): Trace { if (fs.statSync(file).size > 200e6) throw new Error('This trace file is too large.'); const text = fs.readFileSync(file, 'utf8'), t = fromFile(text), bad = mismatch(t, d); if (bad.length) throw new Error(`This trace does not belong to this replay. ${bad[0]}`); fs.mkdirSync(path.join(this.root, 'replays'), { recursive: true }); fs.writeFileSync(path.join(this.root, 'replays', `${d.digest}.trace.jsonl`), text); return t; }

  marks(digest: string): Mark[] { return this.db.all('SELECT * FROM marks WHERE digest=? ORDER BY round, created_at', digest).map(r => ({ id: r.id, digest: r.digest, round: r.round, unit: r.unit, text: r.text, tags: r.tags ? r.tags.split(',') : [], at: r.created_at })); }
  saveMark(m: { id: string | null; digest: string; round: number; unit: number | null; text: string; tags: string[] }): Mark[] { const tags = [...new Set(m.tags.map(t => t.trim().replaceAll(',', ' ')).filter(Boolean))].join(','); this.db.run('INSERT INTO marks(id,digest,round,unit,text,tags,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET round=excluded.round, unit=excluded.unit, text=excluded.text, tags=excluded.tags', m.id ?? short(randomUUID().replaceAll('-', '')), m.digest, m.round, m.unit, m.text, tags, Date.now()); return this.marks(m.digest); }
  deleteMark(id: string): Mark[] { const m = this.db.get('SELECT digest FROM marks WHERE id=?', id); this.db.run('DELETE FROM marks WHERE id=?', id); return m ? this.marks(m.digest) : []; }
  note(digest: string): { notes: string; tags: string[] } { const r = this.db.get('SELECT * FROM replay_notes WHERE digest=?', digest); return { notes: r?.notes ?? '', tags: r?.tags ? r.tags.split(',') : [] }; }
  saveNote(o: { digest: string; notes: string; tags: string[] }) { this.db.run('INSERT INTO replay_notes(digest,notes,tags) VALUES(?,?,?) ON CONFLICT(digest) DO UPDATE SET notes=excluded.notes, tags=excluded.tags', o.digest, o.notes, [...new Set(o.tags.map(t => t.trim().replaceAll(',', ' ')).filter(Boolean))].join(',')); }
}
