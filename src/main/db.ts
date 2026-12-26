import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const MIGRATIONS = [`
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE projects(id TEXT PRIMARY KEY, path TEXT NOT NULL, trusted_at INTEGER, profile TEXT, is_demo INTEGER NOT NULL DEFAULT 0, opened_at INTEGER NOT NULL);
CREATE TABLE bot_labels(project_id TEXT, bot_id TEXT, label TEXT, debug TEXT, PRIMARY KEY(project_id, bot_id));
CREATE TABLE snapshots(id TEXT PRIMARY KEY, package TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, artifact_hash TEXT NOT NULL, source_hash TEXT NOT NULL, debug TEXT NOT NULL,
  origin TEXT NOT NULL, bot_id TEXT, git TEXT, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, has_source INTEGER NOT NULL, imported INTEGER NOT NULL DEFAULT 0, is_demo INTEGER NOT NULL DEFAULT 0, removed_at INTEGER);
CREATE TABLE engines(id TEXT PRIMARY KEY, profile TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE maps(id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, imported INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE map_tags(map_id TEXT, tag TEXT, PRIMARY KEY(map_id, tag));
CREATE TABLE groups(id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, members TEXT NOT NULL, holdout INTEGER NOT NULL DEFAULT 0);
CREATE TABLE presets(id TEXT PRIMARY KEY, name TEXT NOT NULL, input TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE experiments(id TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, purpose TEXT NOT NULL, status TEXT NOT NULL, input TEXT NOT NULL, engine_id TEXT, settings TEXT NOT NULL,
  project_id TEXT, is_demo INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, ended_at INTEGER, active_ms INTEGER NOT NULL DEFAULT 0, message TEXT, change_summary TEXT NOT NULL DEFAULT '');
CREATE TABLE approvals(id INTEGER PRIMARY KEY, experiment_id TEXT NOT NULL, starts INTEGER NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE jobs(id TEXT PRIMARY KEY, experiment_id TEXT NOT NULL, seq INTEGER NOT NULL, subject TEXT NOT NULL, opponent TEXT NOT NULL, version TEXT, map_id TEXT NOT NULL, side TEXT NOT NULL,
  a TEXT NOT NULL, b TEXT NOT NULL, pair_key TEXT NOT NULL, spec_key TEXT NOT NULL, status TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, stage INTEGER NOT NULL DEFAULT 0, runner TEXT NOT NULL DEFAULT 'direct', result_attempt TEXT, reused INTEGER NOT NULL DEFAULT 0);
CREATE INDEX jobs_exp ON jobs(experiment_id, status);
CREATE INDEX jobs_spec ON jobs(spec_key);
CREATE TABLE attempts(id TEXT PRIMARY KEY, job_id TEXT NOT NULL, experiment_id TEXT NOT NULL, n INTEGER NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL, pid INTEGER, dir TEXT NOT NULL,
  started_at INTEGER NOT NULL, ended_at INTEGER, exit_code INTEGER, winner TEXT, rounds INTEGER, reason TEXT, error TEXT, detail TEXT, seconds REAL, replay INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, workers INTEGER, peak_mb REAL);
CREATE INDEX attempts_job ON attempts(job_id);
CREATE INDEX attempts_exp ON attempts(experiment_id);
-- The start budget is a rule of the database, not a habit of the scheduler: a start beyond what was approved cannot be written down.
CREATE TRIGGER start_budget BEFORE INSERT ON attempts
WHEN (SELECT COUNT(*) FROM attempts WHERE experiment_id = NEW.experiment_id) >= (SELECT COALESCE(SUM(starts), 0) FROM approvals WHERE experiment_id = NEW.experiment_id)
BEGIN SELECT RAISE(ABORT, 'start budget used up'); END;
-- One live attempt per job, whatever happens.
CREATE UNIQUE INDEX one_live_attempt ON attempts(job_id) WHERE state = 'running';
CREATE TABLE reviews(job_id TEXT PRIMARY KEY, notes TEXT NOT NULL DEFAULT '', bookmarks TEXT NOT NULL DEFAULT '[]');
CREATE TABLE regression(key TEXT PRIMARY KEY, project_id TEXT NOT NULL, opponent_bot TEXT NOT NULL, opponent_name TEXT NOT NULL, map_id TEXT NOT NULL, map_name TEXT NOT NULL, side TEXT NOT NULL, from_job TEXT, added_at INTEGER NOT NULL);
CREATE TABLE calibrations(id INTEGER PRIMARY KEY, experiment_id TEXT, workers INTEGER, games INTEGER, per_minute REAL, failures INTEGER, peak_mb REAL, ui_lag_ms REAL, at INTEGER);
`, `
-- The version tree. One tree for each season, so it survives moving the project folder.
CREATE TABLE lanes(id TEXT PRIMARY KEY, tree TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, pos INTEGER NOT NULL);
CREATE TABLE versions(id TEXT PRIMARY KEY, tree TEXT NOT NULL, name TEXT NOT NULL, lane_id TEXT REFERENCES lanes(id) ON DELETE SET NULL, parent_id TEXT REFERENCES versions(id),
  parent_state TEXT NOT NULL CHECK(parent_state IN ('known','unknown','original')), state TEXT NOT NULL CHECK(state IN ('saved','draft')), work_dir TEXT,
  author TEXT NOT NULL DEFAULT '', date TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', collapsed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  CHECK((parent_state = 'known') = (parent_id IS NOT NULL)), CHECK(parent_id IS NULL OR parent_id <> id));
CREATE UNIQUE INDEX one_original ON versions(tree) WHERE parent_state = 'original';
CREATE TABLE builds(id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('clean','debug')), package TEXT NOT NULL, language TEXT NOT NULL,
  hash TEXT NOT NULL, content_hash TEXT NOT NULL, files INTEGER NOT NULL, bytes INTEGER NOT NULL, origin TEXT NOT NULL, git TEXT, snapshot_id TEXT, problem TEXT, saved_at INTEGER NOT NULL, UNIQUE(version_id, kind));
-- Ancestry can be corrected, but never into a circle.
CREATE TRIGGER no_cycle BEFORE UPDATE OF parent_id ON versions WHEN NEW.parent_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a version cannot descend from itself') WHERE EXISTS (
  WITH RECURSIVE up(id) AS (SELECT NEW.parent_id UNION SELECT v.parent_id FROM versions v JOIN up ON v.id = up.id WHERE v.parent_id IS NOT NULL) SELECT 1 FROM up WHERE id = NEW.id); END;
-- What a saved build is made of never changes. Only its compiled form may be made again.
CREATE TRIGGER build_frozen BEFORE UPDATE OF version_id, kind, package, language, hash, content_hash, files, bytes, saved_at ON builds
BEGIN SELECT RAISE(ABORT, 'a saved build cannot be changed'); END;
`, `
-- What the user wrote about the bots of a project, and results that came from a file instead of this app.
CREATE TABLE bot_info(project_id TEXT NOT NULL, bot_id TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', hidden INTEGER NOT NULL DEFAULT 0, owner TEXT CHECK(owner IN ('mine','reference')), family TEXT, PRIMARY KEY(project_id, bot_id));
CREATE TABLE outside(project_id TEXT NOT NULL, file TEXT NOT NULL, file_hash TEXT NOT NULL, bot TEXT NOT NULL, bot_hash TEXT, opponent TEXT NOT NULL, opponent_hash TEXT, map TEXT NOT NULL, side TEXT NOT NULL, outcome TEXT NOT NULL, rounds INTEGER);
CREATE INDEX outside_bot ON outside(project_id, bot);
`, `
-- Replays: the fingerprint of the file that belongs to a result, files brought in by hand, bookmarks and notes.
ALTER TABLE attempts ADD COLUMN digest TEXT;
CREATE TABLE replays(digest TEXT PRIMARY KEY, name TEXT NOT NULL, map TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, winner TEXT, rounds INTEGER NOT NULL, imported_at INTEGER NOT NULL);
CREATE TABLE marks(id TEXT PRIMARY KEY, digest TEXT NOT NULL, round INTEGER NOT NULL, unit INTEGER, text TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX marks_digest ON marks(digest);
CREATE TABLE replay_notes(digest TEXT PRIMARY KEY, notes TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '');
`, `
-- Benchmarks. What a suite is made of never changes; a changed one is a new suite. The champion is only ever set by a person, and earlier ones stay on record.
CREATE TABLE suites(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, manifest TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, opened INTEGER NOT NULL DEFAULT 0, seen_games INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TRIGGER suite_frozen BEFORE UPDATE OF id, project_id, manifest, created_at ON suites BEGIN SELECT RAISE(ABORT, 'a benchmark cannot be changed'); END;
CREATE TABLE champions(id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, snapshot_id TEXT, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE INDEX jobs_map ON jobs(map_id);
`];

export type Row = Record<string, any>;
export class Db {
  readonly raw: DatabaseSync; private depth = 0; private cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;');
    const v = (this.raw.prepare('PRAGMA user_version').get() as Row).user_version as number;
    if (v > MIGRATIONS.length) throw new Error(`This data was written by a newer version of Battlebench (format ${v}). Update the app to open it.`);
    // a copy from before the change, so that an older version of the app can be used again
    if (v > 0 && v < MIGRATIONS.length && file !== ':memory:') { const b = `${file}.format-${v}.bak`; if (!fs.existsSync(b)) this.raw.exec(`VACUUM INTO '${b.replaceAll("'", "''")}'`); }
    for (let i = v; i < MIGRATIONS.length; i++) this.tx(() => { this.raw.exec(MIGRATIONS[i]); this.raw.exec(`PRAGMA user_version=${i + 1}`); });
  }
  private st(sql: string) { let s = this.cache.get(sql); if (!s) { s = this.raw.prepare(sql); this.cache.set(sql, s); } return s; }
  all(sql: string, ...p: SQLInputValue[]): Row[] { return this.st(sql).all(...p) as Row[]; }
  get(sql: string, ...p: SQLInputValue[]): Row | undefined { return this.st(sql).get(...p) as Row | undefined; }
  run(sql: string, ...p: SQLInputValue[]) { return this.st(sql).run(...p); }
  insert(table: string, row: Row) { const k = Object.keys(row); this.run(`INSERT INTO ${table}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`, ...k.map(x => row[x] as SQLInputValue)); }
  tx<T>(f: () => T): T {
    if (this.depth > 0) return f();
    this.depth++; this.raw.exec('BEGIN IMMEDIATE');
    try { const r = f(); this.raw.exec('COMMIT'); return r; } catch (e) { this.raw.exec('ROLLBACK'); throw e; } finally { this.depth--; }
  }
  meta(k: string): string | null { return this.get('SELECT v FROM meta WHERE k=?', k)?.v ?? null; }
  setMeta(k: string, v: string) { this.run('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v); }
  close() { this.cache.clear(); this.raw.close(); }
}
