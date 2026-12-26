import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { ended, go, lab, plan, status, until, type Lab } from '../helpers/lab';
import { Service } from '../../src/main/service';
import { compare } from '../../src/shared/stats';
import { alive } from '../../src/main/java';

let L: Lab | null = null; afterEach(async () => { await L?.close().catch(() => {}); L = null; });
const attempts = (l: Lab, e: string) => l.s.db.all('SELECT * FROM attempts WHERE experiment_id=?', e);

describe('running an experiment (demo engine, real processes)', () => {
  it('plays exactly the approved games, never more at once than allowed, and pairs them', async () => {
    L = await lab(); const p = plan(L.s, { nMaps: 5, opponents: L.s.bots().filter(b => ['marlin', 'basilisk'].includes(b.package)).map(b => b.id) }), v = L.s.preview(p); expect([v.games, v.pairs, v.starts]).toEqual([40, 20, 40]);
    const id = go(L.s, p); await ended(L.s, id); const r = L.s.results(id), c = compare(r.rows, r.rows.find(g => g.version === 'baseline')!.subject, r.rows.find(g => g.version === 'candidate')!.subject);
    expect(L.starts()).toBe(40); expect(attempts(L, id)).toHaveLength(40); expect(L.maxAtOnce()).toBeLessThanOrEqual(3); expect(L.maxAtOnce()).toBeGreaterThan(1); expect(c.complete).toBe(20); expect(c.gained + c.lost + c.bothWon + c.bothLost).toBe(20);
    expect(new Set(attempts(L, id).map(a => a.dir)).size).toBe(40);                                  // every game wrote into its own folder
    for (const a of attempts(L, id)) { const f = JSON.parse(fs.readFileSync(path.join(a.dir, 'match.demo.json'), 'utf8')); expect(f.rounds).toBe(a.rounds); expect(fs.existsSync(path.join(a.dir, 'match.partial.demo.json'))).toBe(false); }
  });
  it('refuses to start when the numbers on the button are not the schedule', async () => { L = await lab(); const p = plan(L.s); expect(() => L!.s.start({ plan: p, games: 14, starts: 14 })).toThrow(/schedule changed/); expect(L.s.experiments()).toHaveLength(0); });
  it('cannot write down a start beyond the approval, whoever asks', async () => {
    L = await lab(); const id = go(L.s, plan(L.s)); await ended(L.s, id); const j = L.s.rows(id)[0].jobId;
    expect(() => L!.s.db.insert('attempts', { id: 'x', job_id: j, experiment_id: id, n: 2, kind: 'retry', state: 'running', dir: '', started_at: 0 })).toThrow(/budget/);
    L.s.db.run("UPDATE jobs SET status='pending', result_attempt=NULL WHERE id=?", j); L.s.db.run("UPDATE experiments SET status='running' WHERE id=?", id); await until(() => status(L!.s, id) === 'paused'); expect(L.starts()).toBe(8);
  });
  it('does not repeat failed games by itself; a retry is counted apart', async () => {
    L = await lab({ env: { BATTLEBENCH_FAULT: 'crash' } }); const id = go(L.s, plan(L.s, { nMaps: 1 })); await ended(L.s, id); await new Promise(r => setTimeout(r, 150));
    expect(L.starts()).toBe(4); const rows = L.s.rows(id); expect(rows.every(r => r.status === 'error' && r.outcome === null && r.error!.includes('exit code 3'))).toBe(true); expect(L.s.logs(rows[0].jobId).diagnostics).toContain('made to fail');
    delete L.env.BATTLEBENCH_FAULT; expect(() => L!.s.retry({ jobs: [rows[0].jobId], starts: 2 })).toThrow(/approved/); L.s.retry({ jobs: [rows[0].jobId], starts: 1 }); await ended(L.s, id);
    const r = L.s.results(id); expect(L.starts()).toBe(5); expect(r.retries).toBe(1); expect(r.experiment.approved).toBe(5); expect(r.rows[0].outcome).not.toBeNull(); expect(r.rows[0].attempts).toBe(2);
  });
  it.each([['garbage', /cannot be read/], ['noreplay', /without a result/]])('reports a %s result as an error, not a loss', async (fault, msg) => { L = await lab({ env: { BATTLEBENCH_FAULT: fault as string } }); const id = go(L.s, plan(L.s, { nMaps: 1, sides: ['A'] })); await ended(L.s, id); for (const r of L.s.rows(id)) { expect(r.status).toBe('error'); expect(r.outcome).toBeNull(); expect(r.error).toMatch(msg as RegExp); } });
  it('stops hung games after the limit and calls them timeouts', async () => { L = await lab({ env: { BATTLEBENCH_FAULT: 'hang' } }); L.s.saveSettings({ timeoutMinutes: 0.01 }); const id = go(L.s, plan(L.s, { nMaps: 1, sides: ['A'] })); await ended(L.s, id); expect(L.s.rows(id).map(r => r.status)).toEqual(['timeout', 'timeout']); for (const a of attempts(L, id)) expect(alive(a.pid)).toBe(false); });
  it('pauses, resumes, drains, cancels one game, cancels the rest', async () => {
    L = await lab({ env: { BATTLEBENCH_DEMO_MS: '250' } }); const id = go(L.s, plan(L.s, { nMaps: 6, workers: 2 })), n = () => L!.starts(); await until(() => n() >= 2);
    L.s.control({ action: 'pause', experimentId: id }); const at = n(); await until(() => L!.s.runner().running === 0); await new Promise(r => setTimeout(r, 200)); expect(n()).toBe(at); expect(status(L.s, id)).toBe('paused');
    L.s.control({ action: 'resume', experimentId: id }); await until(() => n() > at); const live = L.s.runner().workers.find(w => w.jobId)!; L.s.cancelJob(live.jobId!); await until(() => L!.s.rows(id).find(r => r.jobId === live.jobId)!.status === 'cancelled');
    L.s.control({ action: 'drain', experimentId: id }); await until(() => status(L!.s, id) === 'paused'); expect(L.s.runner().running).toBe(0); L.s.control({ action: 'cancelPending', experimentId: id }); await ended(L.s, id); expect(L.s.runner().pending).toBe(0); expect(L.s.rows(id).some(r => r.outcome)).toBe(true);
  });
  it('changing the number of workers never stops a running game', async () => { L = await lab({ env: { BATTLEBENCH_DEMO_MS: '200' } }); const id = go(L.s, plan(L.s, { nMaps: 6, workers: 4 })); await until(() => L!.s.runner().running === 4); L.s.setWorkers(1); await until(() => L!.s.runner().running === 1); expect(L.s.rows(id).filter(r => r.status === 'cancelled')).toHaveLength(0); await ended(L.s, id); expect(L.s.rows(id).every(r => r.status === 'done')).toBe(true); });
  it('plays prioritised games first', async () => { L = await lab({ env: { BATTLEBENCH_DEMO_MS: '120' } }); const id = go(L.s, plan(L.s, { nMaps: 6, workers: 1 })); await until(() => L!.starts() >= 1); const last = L.s.rows(id).slice(-2).map(r => r.jobId); L.s.prioritize(last); await until(() => last.every(j => L!.s.rows(id).find(r => r.jobId === j)!.status === 'done')); expect(L.starts()).toBeLessThan(6); });
  it('waits when the disk is nearly full', async () => { L = await lab(); L.s.saveSettings({ minFreeGb: 500 }); L.s.saveSettings({ minFreeGb: 1e9 }); const id = go(L.s, plan(L.s)); await until(() => L!.s.runner().pauseReason); expect(L.starts()).toBe(0); expect(L.s.runner().pauseReason).toMatch(/free on the disk/); L.s.saveSettings({ minFreeGb: 0 }); await ended(L.s, id); });
});

describe('the same game twice', () => {
  it('warns about repeats, reuses results on request, and repeats a pair only when told to', async () => {
    L = await lab(); const p = plan(L.s), id = go(L.s, p); await ended(L.s, id); const v = L.s.preview(p); expect(v.issues.find(i => i.code === 'duplicate')!.text).toContain('8 of these games'); const w = L.s.preview({ ...p, reuse: true }); expect([w.games, w.starts, w.reused]).toEqual([8, 0, 8]);
    const two = go(L.s, { ...p, reuse: true }); await ended(L.s, two); expect(L.starts()).toBe(8); expect(L.s.rows(two).map(r => r.outcome)).toEqual(L.s.rows(id).map(r => r.outcome)); expect(L.s.rows(two).every(r => r.reused)).toBe(true); await expect(L.s.deleteExperiment(id)).rejects.toThrow(/reuse/);
    const [a, b] = L.s.rows(id); expect(() => L!.s.rerunPair({ jobs: [a.jobId, b.jobId], starts: 1 })).toThrow(/approved/); const again = L.s.rerunPair({ jobs: [a.jobId, b.jobId], starts: 2 }); await ended(L.s, again); expect(L.starts()).toBe(10); expect(L.s.rows(again).map(r => [r.outcome, r.rounds])).toEqual([[a.outcome, a.rounds], [b.outcome, b.rounds]]);
  });
  it('plays old experiments from frozen files after the project changed', async () => {
    L = await lab(); const id = go(L.s, plan(L.s)); await ended(L.s, id); const [a, b] = L.s.rows(id), f = path.join(L.root, 'demo-project', 'bots', 'kestrel_v2', 'bot.json'), j = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...j, strength: -9, version: '2' })); await L.s.refreshProject();
    const again = L.s.rerunPair({ jobs: [a.jobId, b.jobId], starts: 2 }); await ended(L.s, again); expect(L.s.rows(again).map(r => r.rounds)).toEqual([a.rounds, b.rounds]);
    const fresh = go(L.s, plan(L.s)); await ended(L.s, fresh); expect(L.s.rows(fresh)[1].subject).not.toBe(b.subject);
    await L.s.cleanup([b.subject]); expect((await L.s.pair({ baseline: a.jobId, candidate: b.jobId })).rerunBlocked).toMatch(/cleaned up/); expect(() => L!.s.rerunPair({ jobs: [b.jobId], starts: 1 })).toThrow(/cleaned up/);
  });
  it('refuses to compare a build with itself', async () => { L = await lab(); const b = L.s.bots().find(x => x.package === 'kestrel_v1')!.id; expect(L.s.preview(plan(L.s, { baselines: [b], candidates: [b] })).issues.some(i => i.level === 'error')).toBe(true); });
});

describe('after a crash', () => {
  it('keeps finished games, adopts one that still runs, marks the dead one, and starts nothing on its own', async () => {
    L = await lab({ env: { BATTLEBENCH_DEMO_MS: '900' } }); const root = L.root, id = go(L.s, plan(L.s, { nMaps: 4, workers: 3 })); await until(() => L!.s.rows(id).filter(r => r.status === 'done').length >= 3 && L!.s.runner().running === 3);
    // the app dies: no shutdown, its timers and memory are gone, the games live on
    const old = L; clearInterval((old.s.sched as any).timer); (old.s.sched as any).stopped = true; old.s.sched.slots.length = 0; const live = attempts(old, id).filter(a => a.state === 'running'); (old.s.sched as any).write = () => {}; (old.s.sched as any).done = () => {}; const starts = old.starts();
    process.kill(-live[0].pid, 'SIGKILL'); await until(() => !alive(live[0].pid)); old.s.db.run('UPDATE attempts SET pid=NULL WHERE id=?', live[1].id);      // died before the pid was written
    const pidReuse = spawn('sleep', ['30']); old.s.db.run('UPDATE attempts SET pid=? WHERE id=?', pidReuse.pid!, live[0].id);                                  // its number now belongs to a stranger
    old.s.db.close(); L = null; const next = await lab({ root, env: { BATTLEBENCH_DEMO_MS: '30' }, demo: false }); L = next;
    expect(next.s.boot().recovered!.interrupted).toBe(1); expect(next.s.boot().recovered!.adopted + next.s.boot().recovered!.finished).toBe(2); expect(status(next.s, id)).toBe('paused'); expect(alive(pidReuse.pid!)).toBe(true); pidReuse.kill();
    await until(() => next.s.runner().running === 0); await new Promise(r => setTimeout(r, 200)); expect(next.starts()).toBe(0); const mid = next.s.rows(id); expect(mid.filter(r => r.status === 'interrupted')).toHaveLength(1); expect(mid.filter(r => r.status === 'running')).toHaveLength(0);
    next.s.control({ action: 'resume', experimentId: id }); await ended(next.s, id); expect(starts + next.starts()).toBe(16); expect(attempts(next, id)).toHaveLength(16); expect(next.s.rows(id).filter(r => r.status === 'done')).toHaveLength(15);
  });
  it('a normal close stops only our games and keeps the rest waiting', async () => { L = await lab({ env: { BATTLEBENCH_DEMO_MS: '4000' } }); const root = L.root, id = go(L.s, plan(L.s)); await until(() => L!.s.runner().running === 3); const pids = attempts(L, id).map(a => a.pid); await L.close(); for (const p of pids) expect(alive(p)).toBe(false); L = await lab({ root, demo: false }); expect(status(L.s, id)).toBe('paused'); expect(L.s.rows(id).filter(r => r.status === 'cancelled')).toHaveLength(3); expect(L.s.rows(id).filter(r => r.status === 'pending')).toHaveLength(5); });
});

describe('planning help', () => {
  it('watches holdout maps, debug mixes and earlier use', async () => {
    L = await lab(); const m = L.s.maps(); L.s.saveGroup({ id: null, kind: 'maps', name: 'Holdout', members: [m[0].id], holdout: true }); const codes = (o: object) => L!.s.preview(plan(L!.s, o)).issues.map(i => i.code); expect(codes({})).toContain('holdout'); expect(codes({ purpose: 'holdout' })).not.toContain('holdout');
    const id = go(L.s, plan(L.s, { nMaps: 1 })); await ended(L.s, id); expect(codes({ purpose: 'holdout' })).toContain('holdout-used'); expect(codes({ candidates: [L.s.bots().find(b => b.package === 'kestrel_v2_debug')!.id] })).toContain('mixed'); expect(L.s.preview(plan(L.s)).etaSeconds).not.toBeNull();
  });
  it('shows no made-up time before anything was measured', async () => { L = await lab(); expect(L.s.preview(plan(L.s)).etaSeconds).toBeNull(); });
  it('deletes replays of unchanged pairs when asked, and keeps the changed ones', async () => { L = await lab(); const id = go(L.s, plan(L.s, { nMaps: 10, retention: 'changed', opponents: L.s.bots().filter(b => ['marlin', 'basilisk'].includes(b.package)).map(b => b.id) })); await ended(L.s, id); const r = L.s.results(id), c = compare(r.rows, r.rows.find(g => g.version === 'baseline')!.subject, r.rows.find(g => g.version === 'candidate')!.subject); expect(c.gained + c.lost).toBeGreaterThan(0); for (const p of c.pairs) expect(p.baseline!.replay && p.candidate!.replay).toBe(p.kind === 'gained' || p.kind === 'lost'); });
  it('measures speed stage by stage', async () => { L = await lab({ env: { BATTLEBENCH_DEMO_MS: '80' } }); const p = plan(L.s, { mode: 'calibration', baselines: [], stages: [1, 3], nMaps: 3 }); const v = L.s.preview(p); expect(v.games).toBe(12); const id = go(L.s, p); await ended(L.s, id); const c = L.s.calibrations(); expect(c.map(x => [x.workers, x.games, x.failures]).sort()).toEqual([[1, 6, 0], [3, 6, 0]]); expect(c.find(x => x.workers === 3)!.gamesPerMinute).toBeGreaterThan(c.find(x => x.workers === 1)!.gamesPerMinute); });
  it('exports without paths, and says that demo data is demo data', async () => {
    L = await lab(); const id = go(L.s, plan(L.s, { name: 'Test' })); await ended(L.s, id); const r = L.s.results(id), o = { baseline: r.rows[0].subject, candidate: r.rows[1].subject, modelName: '', author: '', version: '', weaknesses: '', anonymous: false, keepPaths: false, jobs: r.rows.slice(0, 2).map(g => g.jobId) };
    for (const format of ['csv', 'json', 'discord'] as const) { const t = L.s.exportPreview({ id, options: { ...o, format } }).files[0].text!; expect(t).not.toContain(L.root); expect(t.length).toBeGreaterThan(100); } expect(L.s.exportPreview({ id, options: { ...o, format: 'discord' } }).files[0].text).toContain('DEMO DATA');
    L.s.renameExperiment({ id, name: 'kestrel_v2 against kestrel_v1' }); for (const format of ['discord', 'json', 'csv'] as const) { const p = L.s.exportPreview({ id, options: { ...o, format, anonymous: true } }).files[0]; expect(p.name + p.text).not.toMatch(/kestrel|marlin/i); }
    const z = L.s.exportPreview({ id, options: { ...o, format: 'replays' } }); expect(z.files.length).toBe(4); expect(z.warnings.join()).toContain('package names'); await L.s.exportSave({ id, options: { ...o, format: 'csv', anonymous: true } }); expect(fs.readFileSync(L.saved[0], 'utf8')).not.toMatch(/kestrel/i);
  });
  it('opens a database only once per format and refuses a newer one', async () => { L = await lab(); const root = L.root; L.s.db.raw.exec('PRAGMA user_version=99'); await L.close(); L = null; expect(() => new Service(root, {} as never, {} as never, 't', () => {})).toThrow(/newer version/); });
});
