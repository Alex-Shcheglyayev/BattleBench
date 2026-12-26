import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Db, Row } from './db';
import type { Collected, Launch } from './adapters/types';
import { freeBytes, removeDir } from './files';
import type { EngineProfile, JobStatus, QueueRow, RunnerState, Settings, WorkerView } from '../shared/types';

export interface Proc { pid: number | undefined; onPid?(cb: (pid: number) => void): void; onExit(cb: (code: number | null) => void): void; kill(): void }
export interface Host {
  mapFile?(job: Row, exp: Row): string | undefined;
  start(l: Launch, stdout: string, stderr: string, belowNormal: boolean): Proc;
  collect(season: string, dir: string, expect: { a: string; b: string; map: string; mapFile?: string }): Promise<Collected>;
  launchFor(job: Row, exp: Row, attemptId: string, dir: string): Launch;
  owns(pid: number, attemptId: string): Promise<boolean>;
  find(attemptId: string): Promise<number | null>;
  killPid(pid: number): void;
  alive(pid: number): boolean;
  memoryMb?(pids: number[]): Promise<number | null>;
  uiLagMs?(reset: boolean): number | null;
}
interface Slot { slot: number; job: Row; exp: Row; attempt: string; proc: Proc | null; pid: number | null; startedAt: number; state: WorkerView['state']; end: null | 'cancelled' | 'timeout'; adopted: boolean }
const LIVE = "('running','draining')";

/**
 * Runs approved jobs, never more. Rules:
 * - a game starts only while its experiment is `running`, and an experiment becomes `running` only through a user action (start, resume);
 * - every start is written down first; the database refuses a start beyond the approved number (trigger start_budget);
 * - a failed start is never repeated on its own. A retry is a new approval;
 * - the first attempt with a valid official result counts. Later ones are kept, but do not replace it.
 */
export class Scheduler {
  slots: Slot[] = []; private timer: NodeJS.Timeout | null = null; private free: number | null = null; private freeAt = 0; private lastTick = 0; private stopped = false;
  private peak = 0; private memAt = 0; pauseReason: string | null = null; prepare: string | null = null; private finishing = new Set<Promise<void>>();
  constructor(private db: Db, private root: string, private host: Host, private settings: () => Settings, private changed: (what: 'state' | 'results') => void) {}

  begin(intervalMs = 500) { this.lastTick = Date.now(); this.timer = setInterval(() => { void this.tick(); }, intervalMs); }
  async close() { this.stopped = true; if (this.timer) clearInterval(this.timer); await Promise.all(this.finishing); }

  // ---- starting

  current(): Row | undefined { return this.db.get(`SELECT * FROM experiments WHERE status IN ${LIVE} ORDER BY created_at LIMIT 1`); }
  target(exp: Row | undefined): number {
    const s = this.settings(); if (!exp) return s.workers;
    if (exp.mode === 'calibration') { const st = this.stage(exp); return (JSON.parse(exp.input).stages as number[] | undefined)?.[st ?? 0] ?? 1; }
    if (exp.mode === 'parity' || JSON.parse(exp.settings).runner === 'gradle') return 1;
    return s.workers;
  }
  private stage(exp: Row): number | null { return this.db.get("SELECT MIN(stage) s FROM jobs WHERE experiment_id=? AND status IN ('pending','running')", exp.id)?.s ?? null; }

  async tick() {
    if (this.stopped) return;
    const now = Date.now(), dt = Math.min(5000, now - this.lastTick); this.lastTick = now;
    if (now - this.freeAt > 8000) { this.freeAt = now; this.free = await freeBytes(this.root); }
    const limit = this.settings().timeoutMinutes * 60000;
    for (const s of this.slots) if (!s.end && s.state === 'running' && now - s.startedAt > limit) this.end(s, 'timeout');
    const exp = this.current();
    if (exp) {
      if (this.slots.length) this.db.run('UPDATE experiments SET active_ms=active_ms+? WHERE id=?', dt, exp.id);
      if (exp.mode === 'calibration' && this.host.memoryMb && now - this.memAt > 4000 && this.slots.length) { this.memAt = now; void this.host.memoryMb(this.slots.flatMap(s => s.pid ? [s.pid] : [])).then(m => { if (m) this.peak = Math.max(this.peak, m); }); }
      if (exp.status === 'draining') { if (!this.slots.some(s => s.exp.id === exp.id)) { this.setStatus(exp.id, 'paused', 'Finished the running games, then stopped.'); } }
      else if (this.free !== null && this.free < this.settings().minFreeGb * 1e9) { if (!this.pauseReason) { this.pauseReason = `Less than ${this.settings().minFreeGb} GB free on the disk. No new games start until there is room.`; this.changed('state'); } }
      else { this.pauseReason = null; while (!this.stopped && this.slots.length < this.target(exp) && this.startNext(exp)) { /* fill the workers */ } }
      this.settle(exp.id);
    }
    if (this.slots.length || exp) this.changed('state');
  }

  private startNext(exp: Row): boolean {
    const st = this.stage(exp); if (st === null) return false;
    if (exp.mode === 'calibration' || exp.mode === 'parity') if (this.slots.some(s => s.job.stage !== st)) return false;
    const job = this.db.get("SELECT * FROM jobs WHERE experiment_id=? AND status='pending' AND stage=? ORDER BY priority DESC, seq LIMIT 1", exp.id, st);
    if (!job) return false;
    const id = randomUUID(), n = (this.db.get('SELECT COUNT(*) n FROM attempts WHERE job_id=?', job.id)!.n as number) + 1, dir = path.join(this.root, 'runs', exp.id, job.id, `attempt-${n}`), now = Date.now();
    try {
      this.db.tx(() => {
        this.db.insert('attempts', { id, job_id: job.id, experiment_id: exp.id, n, kind: n === 1 ? 'first' : 'retry', state: 'running', pid: null, dir, started_at: now, workers: this.target(exp) });
        this.db.run("UPDATE jobs SET status='running' WHERE id=?", job.id);
      });
    } catch (e) {
      if (!/start budget/.test(String(e))) throw e;
      this.setStatus(exp.id, 'paused', 'The approved number of game starts is used up. Approve more to go on.'); return false;
    }
    const taken = new Set(this.slots.map(s => s.slot)); let slot = 1; while (taken.has(slot)) slot++;
    const s: Slot = { slot, job, exp, attempt: id, proc: null, pid: null, startedAt: now, state: 'starting', end: null, adopted: false };
    this.slots.push(s);
    try {
      fs.mkdirSync(dir, { recursive: true });
      s.proc = this.host.start(this.host.launchFor(job, exp, id, dir), path.join(dir, 'stdout.log'), path.join(dir, 'stderr.log'), this.settings().belowNormal);
      s.pid = s.proc.pid ?? null; s.state = 'running';
      if (s.pid) this.db.run('UPDATE attempts SET pid=? WHERE id=?', s.pid, id);
      s.proc.onPid?.(pid => { s.pid = pid; this.db.run('UPDATE attempts SET pid=? WHERE id=?', pid, id); this.changed('state'); });
      s.proc.onExit(code => this.done(s, code));
    } catch (e) { this.done(s, null, `Could not start the game: ${e instanceof Error ? e.message : e}`); }
    return true;
  }

  // ---- ending

  private done(s: Slot, code: number | null, failure?: string) {
    if (s.state === 'finishing') return;
    s.state = 'finishing';
    const p = this.finalize(s, code, failure).catch(e => this.write(s, { state: 'error', error: `Could not store the result: ${e instanceof Error ? e.message : e}` }, code)).finally(() => { this.slots = this.slots.filter(x => x !== s); this.finishing.delete(p); this.settle(s.exp.id); this.changed('results'); if (!this.stopped) void this.tick(); });
    this.finishing.add(p);
  }
  private async finalize(s: Slot, code: number | null, failure?: string) {
    if (s.end) return this.write(s, { state: s.end, error: s.end === 'timeout' ? `Stopped after ${this.settings().timeoutMinutes} minutes. This is not counted as a loss.` : 'Cancelled by you' }, code);
    if (failure) return this.write(s, { state: 'error', error: failure }, code);
    const [a, b, m] = [this.db.get('SELECT package FROM snapshots WHERE id=?', s.job.a), this.db.get('SELECT package FROM snapshots WHERE id=?', s.job.b), this.db.get('SELECT name FROM maps WHERE id=?', s.job.map_id)];
    const r = await this.host.collect(s.exp.is_demo ? 'demo' : JSON.parse(s.exp.settings).season, this.dirOf(s), { a: a!.package, b: b!.package, map: m!.name, mapFile: this.host.mapFile?.(s.job, s.exp) });
    if (r.ok && (code === 0 || code === null)) return this.write(s, { state: 'done', winner: r.winner ?? 'none', rounds: r.rounds, reason: r.reason, replay: 1, digest: r.digest }, code);
    if (s.adopted && !r.ok) return this.write(s, { state: 'interrupted', error: 'The app was closed or crashed while this game was running', detail: r.detail }, code);
    this.write(s, { state: 'error', error: r.ok ? `The engine ended with code ${code} after writing a result` : `${r.error}${code ? ` (exit code ${code})` : ''}`, detail: r.ok ? '' : r.detail }, code);
  }
  private dirOf(s: Slot) { return this.db.get('SELECT dir FROM attempts WHERE id=?', s.attempt)!.dir as string; }
  private write(s: Slot, r: { state: JobStatus; winner?: string; rounds?: number; reason?: string; error?: string; detail?: string; replay?: number; digest?: string }, code: number | null) {
    const now = Date.now(); let bytes = 0; try { for (const f of fs.readdirSync(this.dirOf(s))) bytes += fs.statSync(path.join(this.dirOf(s), f)).size; } catch { /* nothing written */ }
    this.db.tx(() => {
      this.db.run('UPDATE attempts SET state=?, ended_at=?, exit_code=?, winner=?, rounds=?, reason=?, error=?, detail=?, seconds=?, replay=?, bytes=?, digest=? WHERE id=?', r.state, now, code, r.winner ?? null, r.rounds ?? null, r.reason ?? null, r.error ?? null, r.detail ?? null, (now - s.startedAt) / 1000, r.replay ?? 0, bytes, r.digest ?? null, s.attempt);
      this.settleJob(s.job.id, r.state === 'done' ? s.attempt : null, r.state);
    });
  }
  /** the first valid result stays the result */
  private settleJob(jobId: string, good: string | null, state: JobStatus) {
    const j = this.db.get('SELECT result_attempt FROM jobs WHERE id=?', jobId)!;
    this.db.run('UPDATE jobs SET status=?, result_attempt=? WHERE id=?', j.result_attempt || good ? 'done' : state, j.result_attempt ?? good, jobId);
  }
  private settle(expId: string) {
    const e = this.db.get('SELECT * FROM experiments WHERE id=?', expId)!; if (!['running', 'draining', 'paused'].includes(e.status)) return;
    const n = this.db.get("SELECT SUM(status='pending') p, SUM(status='running') r, SUM(status='cancelled') c, COUNT(*) n FROM jobs WHERE experiment_id=?", expId)!;
    if (e.mode === 'calibration') this.calibrate(e);
    this.retain(e);
    if ((n.p ?? 0) + (n.r ?? 0) > 0 || this.slots.some(s => s.exp.id === expId)) return;
    this.db.run('UPDATE experiments SET status=?, ended_at=?, message=? WHERE id=?', n.c === n.n ? 'cancelled' : 'done', Date.now(), n.c ? `${n.c} games were cancelled` : null, expId);
    this.pauseReason = null; this.changed('results');
  }
  private calibrate(e: Row) {
    const stages = JSON.parse(e.input).stages as number[];
    for (let i = 0; i < stages.length; i++) {
      const j = this.db.all('SELECT status FROM jobs WHERE experiment_id=? AND stage=?', e.id, i); if (!j.length || j.some(x => x.status === 'pending' || x.status === 'running')) continue;
      if (this.db.get('SELECT 1 FROM calibrations WHERE experiment_id=? AND workers=?', e.id, stages[i])) continue;
      const t = this.db.get("SELECT MIN(a.started_at) s, MAX(a.ended_at) x, SUM(a.state='done') ok, COUNT(*) n FROM attempts a JOIN jobs j ON j.id=a.job_id WHERE j.experiment_id=? AND j.stage=?", e.id, i)!; if (!t.n) continue;
      this.db.insert('calibrations', { experiment_id: e.id, workers: stages[i], games: t.n, per_minute: t.ok / Math.max(0.001, (t.x - t.s) / 60000), failures: t.n - t.ok, peak_mb: this.peak || null, ui_lag_ms: this.host.uiLagMs?.(true) ?? null, at: Date.now() }); this.peak = 0;
    }
  }
  /** deletes replays the user said he does not need, once the pair is complete */
  private retain(e: Row) {
    const keep = JSON.parse(e.input).retention as string; if (keep === 'all' || e.mode === 'parity' || e.mode === 'calibration' && keep !== 'none') return;
    const rows = this.db.all("SELECT j.id, j.pair_key, j.subject, j.side, a.id aid, a.dir, a.winner, a.replay FROM jobs j JOIN attempts a ON a.id=j.result_attempt WHERE j.experiment_id=? AND j.reused=0", e.id);
    const del = (r: Row) => { if (!r.replay) return; this.db.run('UPDATE attempts SET replay=0, bytes=0 WHERE id=?', r.aid); void removeDir(this.root, r.dir).catch(() => {}); };
    if (keep === 'none') return rows.forEach(del);
    const planned = this.db.all('SELECT pair_key, COUNT(*) n FROM jobs WHERE experiment_id=? GROUP BY pair_key', e.id);
    for (const p of planned) { const g = rows.filter(r => r.pair_key === p.pair_key); if (p.n > 1 && g.length === p.n && new Set(g.map(r => r.winner === r.side)).size === 1) g.forEach(del); }
  }

  // ---- what the user can do

  private setStatus(id: string, status: string, message: string | null) { this.db.run('UPDATE experiments SET status=?, message=? WHERE id=?', status, message, id); this.changed('state'); }
  resume(id: string) { const e = this.db.get('SELECT * FROM experiments WHERE id=?', id); if (!e || !['paused', 'running', 'draining'].includes(e.status)) throw new Error('This experiment cannot be resumed'); this.setStatus(id, 'running', null); void this.tick(); }
  /** running games go on, no new ones start */
  pause(id: string) { this.setStatus(id, 'paused', 'Paused by you. Running games finish.'); }
  drain(id: string) { this.setStatus(id, 'draining', null); }
  cancelPending(id: string) { this.db.run("UPDATE jobs SET status='cancelled' WHERE experiment_id=? AND status='pending'", id); this.settle(id); this.changed('results'); }
  stopAll(id: string) { this.setStatus(id, 'paused', 'Stopped by you. The stopped games are marked as cancelled.'); for (const s of this.slots) if (s.exp.id === id) this.end(s, 'cancelled'); }
  cancelJob(jobId: string) { const s = this.slots.find(x => x.job.id === jobId); if (s) this.end(s, 'cancelled'); else { const j = this.db.get("SELECT experiment_id FROM jobs WHERE id=? AND status='pending'", jobId); if (j) { this.db.run("UPDATE jobs SET status='cancelled' WHERE id=?", jobId); this.settle(j.experiment_id); this.changed('results'); } } }
  prioritize(ids: string[]) { this.db.tx(() => { const p = (this.db.get('SELECT MAX(priority) m FROM jobs')!.m ?? 0) + 1; for (const i of ids) this.db.run("UPDATE jobs SET priority=? WHERE id=? AND status='pending'", p, i); }); this.changed('state'); }
  /** explicit retry of games that ended without a result: its own approval, its own count */
  retry(ids: string[]): number {
    const jobs = ids.map(i => this.db.get("SELECT * FROM jobs WHERE id=? AND result_attempt IS NULL AND status IN ('error','timeout','cancelled','interrupted')", i)).filter((j): j is Row => !!j); if (!jobs.length) return 0;
    const exp = jobs[0].experiment_id as string; if (jobs.some(j => j.experiment_id !== exp)) throw new Error('Retry one experiment at a time');
    this.db.tx(() => { this.db.insert('approvals', { experiment_id: exp, starts: jobs.length, kind: 'retry', at: Date.now() }); for (const j of jobs) this.db.run("UPDATE jobs SET status='pending' WHERE id=?", j.id); this.db.run("UPDATE experiments SET status='running', ended_at=NULL, message=NULL WHERE id=?", exp); });
    this.changed('results'); void this.tick(); return jobs.length;
  }
  private end(s: Slot, why: 'cancelled' | 'timeout') { if (s.end || s.state === 'finishing') return; s.end = why; if (s.proc) s.proc.kill(); else if (s.pid) this.host.killPid(s.pid); }
  /** for closing the app: stop our games and wait until they are written down */
  async shutdown() { for (const e of this.db.all(`SELECT id FROM experiments WHERE status IN ${LIVE}`)) this.setStatus(e.id, 'paused', 'The app was closed. Press Resume to go on.'); this.stopped = true; for (const s of this.slots) this.end(s, 'cancelled'); const t0 = Date.now(); while (this.slots.length && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 50)); }

  // ---- after a crash

  /** Looks at every attempt that was running when the app went away. Nothing is started here: unfinished experiments wait for Resume. */
  async recover(): Promise<{ adopted: number; finished: number; interrupted: number }> {
    const r = { adopted: 0, finished: 0, interrupted: 0 };
    this.db.run(`UPDATE experiments SET status='paused', message='The app was closed while this was running. Press Resume to go on.' WHERE status IN ${LIVE}`);
    this.db.run("UPDATE experiments SET status='failed', message='The app was closed while the inputs were being prepared. No game was started.', ended_at=? WHERE status='preparing'", Date.now());
    for (const a of this.db.all("SELECT * FROM attempts WHERE state='running'")) {
      const job = this.db.get('SELECT * FROM jobs WHERE id=?', a.job_id)!, exp = this.db.get('SELECT * FROM experiments WHERE id=?', a.experiment_id)!;
      let pid: number | null = a.pid && await this.host.owns(a.pid, a.id) ? a.pid : null; if (!a.pid) pid = await this.host.find(a.id);
      const taken = new Set(this.slots.map(s => s.slot)); let slot = 1; while (taken.has(slot)) slot++;
      const s: Slot = { slot, job, exp, attempt: a.id, proc: null, pid, startedAt: a.started_at, state: 'running', end: null, adopted: true }; this.slots.push(s);
      if (pid) { r.adopted++; this.db.run('UPDATE attempts SET pid=? WHERE id=?', pid, a.id); const watch = setInterval(() => { if (!this.host.alive(pid!)) { clearInterval(watch); this.done(s, null); } }, 700); }
      else { s.state = 'finishing'; await this.finalize(s, null); this.slots = this.slots.filter(x => x !== s); if (this.db.get('SELECT state FROM attempts WHERE id=?', a.id)!.state === 'done') r.finished++; else r.interrupted++; }
    }
    for (const j of this.db.all("SELECT j.id FROM jobs j WHERE j.status='running' AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.job_id=j.id AND a.state='running')")) this.db.run("UPDATE jobs SET status='pending' WHERE id=?", j.id);
    for (const e of this.db.all("SELECT id FROM experiments WHERE status='paused'")) this.settle(e.id);
    this.changed('results'); return r;
  }

  // ---- what the screens see

  focus(): Row | undefined { return this.current() ?? this.db.get("SELECT * FROM experiments WHERE status IN ('paused','preparing') ORDER BY created_at DESC LIMIT 1") ?? this.db.get('SELECT * FROM experiments ORDER BY created_at DESC LIMIT 1'); }
  private name(id: string) { const s = this.db.get('SELECT name FROM snapshots WHERE id=?', id); return (s?.name ?? id) as string; }
  state(isDemo: boolean): RunnerState {
    const e = this.focus(), target = this.target(e), n = e ? this.db.get("SELECT COUNT(*) n, SUM(status='done') d, SUM(status='running') r, SUM(status='pending') p, SUM(status IN ('error','timeout','interrupted')) e, SUM(status='cancelled') c, SUM(reused) u FROM jobs WHERE experiment_id=?", e.id)! : {};
    const starts = e ? this.db.get('SELECT COUNT(*) n FROM attempts WHERE experiment_id=?', e.id)!.n as number : 0, approved = e ? this.db.get('SELECT COALESCE(SUM(starts),0) n FROM approvals WHERE experiment_id=?', e.id)!.n as number : 0;
    const played = e ? this.db.get("SELECT COUNT(*) n, AVG(seconds) s FROM attempts WHERE experiment_id=? AND state='done'", e.id)! : { n: 0, s: null }, active = (e?.active_ms ?? 0) / 1000, gpm = played.n >= 2 && active > 0 ? played.n / active * 60 : null;
    const left = (n.p ?? 0) + (n.r ?? 0), eta = left === 0 ? 0 : played.n >= 2 ? (n.p ?? 0) * played.s / Math.max(1, Math.min(target, left)) + played.s / 2 : null;
    const workers: WorkerView[] = [], count = Math.max(target, ...this.slots.map(s => s.slot), 0);
    for (let i = 1; i <= count; i++) {
      const s = this.slots.find(x => x.slot === i);
      workers.push(!s ? { slot: i, state: 'idle', jobId: null, experimentId: null, attemptId: null, map: null, mapId: null, botA: null, botB: null, version: null, subjectSide: null, opponent: null, pid: null, startedAt: null, round: null }
        : { slot: i, state: s.state, jobId: s.job.id, experimentId: s.exp.id, attemptId: s.attempt, map: this.db.get('SELECT name FROM maps WHERE id=?', s.job.map_id)?.name ?? '', mapId: s.job.map_id, botA: this.name(s.job.a), botB: this.name(s.job.b), version: s.job.version, subjectSide: s.job.side, opponent: this.name(s.job.opponent), pid: s.pid, startedAt: s.startedAt, round: null });
    }
    return { experimentId: e?.id ?? null, experimentName: e?.name ?? '', experimentStatus: e?.status ?? 'none', prepare: this.prepare, total: n.n ?? 0, done: n.d ?? 0, running: n.r ?? 0, pending: n.p ?? 0, errors: n.e ?? 0, cancelled: n.c ?? 0, reused: n.u ?? 0, starts, approved,
      startedAt: e?.created_at ?? null, activeSeconds: active, gamesPerMinute: gpm, etaSeconds: eta, paused: e?.status === 'paused', draining: e?.status === 'draining', pauseReason: this.pauseReason ?? (['paused', 'failed'].includes(e?.status) ? e!.message : null), workers, workerTarget: target, diskFree: this.free, isDemo: e ? !!e.is_demo : isDemo, liveBoard: false,
      queuedExperiments: this.db.get(`SELECT COUNT(*) n FROM experiments WHERE status IN ${LIVE}`)!.n - (e && ['running', 'draining'].includes(e.status) ? 1 : 0) };
  }
  queue(expId: string): QueueRow[] {
    return this.db.all(`SELECT j.id, j.seq, j.map_id, m.name map, o.name opponent, s.name subject, j.version, j.side, j.status, j.priority, a.winner, a.rounds, (SELECT error FROM attempts x WHERE x.job_id=j.id ORDER BY x.n DESC LIMIT 1) err
      FROM jobs j JOIN maps m ON m.id=j.map_id JOIN snapshots o ON o.id=j.opponent JOIN snapshots s ON s.id=j.subject LEFT JOIN attempts a ON a.id=j.result_attempt WHERE j.experiment_id=? ORDER BY j.seq`, expId)
      .map(r => ({ jobId: r.id, seq: r.seq, map: r.map, mapId: r.map_id, opponent: r.opponent, subject: r.subject, version: r.version, side: r.side, status: r.status, worker: this.slots.find(s => s.job.id === r.id)?.slot ?? null, outcome: r.winner === null || r.winner === undefined ? null : r.winner === 'none' ? 'draw' : r.winner === r.side ? 'win' : 'loss', rounds: r.rounds ?? null, error: r.status === 'done' ? null : r.err ?? null, priority: r.priority }));
  }
}
export type { EngineProfile };
