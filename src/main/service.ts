import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gunzipSync, zipSync } from 'fflate';
import type { Api, Boot, ExportOptions, ExportPreview, RegressionRow, ResultsData } from '../shared/api';
import type { Leaderboard, Purpose, BotEntry, DebugStatus, EngineProfile, ExperimentRow, GameRow, Group, Issue, MachineInfo, MapEntry, PairDetail, PairSide, PlanInput, PlanPreview, Preset, ProjectInfo, ReplayMetrics, Settings, StorageUse } from '../shared/types';
import { buildJobs, countPlan } from '../shared/planner';
import { compare } from '../shared/stats';
import { Db, type Row } from './db';
import { detect, findBots, findClasspath, findMaps, findViewer, gitHead, mapEntry, type Detected, type FoundMap } from './discovery';
import { dirSize, freeBytes, inside, removeDir, sha, short, walk, writeAtomic } from './files';
import { checkJdk, findJdks, javaBin, relTo, run, type Jdk } from './java';
import { copyProject, probe } from './gradle';
import { CompileError, Snapshots } from './snapshots';
import { Scheduler, type Host } from './scheduler';
import { season } from './adapters';
import type { Launch, LaunchSpec } from './adapters/types';
import { diffDirs } from './diff';
import { writeDemoProject } from './demo-project';
import { anonymize, discord, gameTable, manifest, readReplay, redactor } from './exporter';
import { readTail } from './adapters/bc26';
import { today, Versions, type Source } from './versions';
import { notesSchema } from './contract';
import { Library } from './library';
import { Bench } from './bench';
import { PcMeter } from './pc';
import type { Art } from './art';
import { METHOD, POLICY, strata, type Build, type Manifest, type Standing } from '../shared/bench';
import type { FoundReplay, Repeat } from '../shared/types';
import type { BotGame } from '../shared/weak';
import { Replays, type Located, type ReplayReader } from './replays';
import { fileDigest } from './read';
import type { Limits } from '../shared/replay/flags';
import type { ReplayRef } from '../shared/types';
import type { Place, BuildSource, ImportSet, Tree, VersionMeta } from '../shared/types';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';

export interface Desktop { /** share of the processor and memory that this app itself takes */ appUse?(): { cpu: number; memory: number }; pickFolder(title: string): Promise<string | null>; pickFiles(title: string, ext: string): Promise<string[]>; pickFile(title: string): Promise<string | null>; saveFile(name: string): Promise<string | null>; reveal(file: string): void; openPath(p: string): Promise<string>; launch(file: string): void; copy(text: string): void }
export interface StandingsAsk { manifest: Manifest; suite: string; builds: Build[]; champion: string | null; opened: number }
export type BaseHost = Omit<Host, 'launchFor' | 'mapFile'> & { metrics(season: string, file: string): Promise<ReplayMetrics>; standings(o: StandingsAsk): Promise<Standing[]>; art(file: string): Promise<Art>; } & ReplayReader;
type Impl = { [K in keyof Api]: (...a: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> };

export function machine(): MachineInfo {
  const cpus = os.cpus(), logical = cpus.length || 1, gb = os.totalmem() / 1073741824, phys = Math.max(1, Math.round(logical / 2)), byCpu = Math.max(1, Math.floor(logical / 3)), byMem = Math.max(1, Math.floor((gb - 4) / 2)), s = Math.min(byCpu, byMem);
  return { cpu: cpus[0]?.model.trim() ?? 'unknown', logical, physicalGuess: phys, memoryGb: Math.round(gb), platform: `${os.type()} ${os.release()}`, suggestedWorkers: s, maxWorkers: Math.max(1, Math.min(logical, Math.max(1, Math.floor((gb - 2) / 1)))), why: s === byCpu ? `a third of ${logical} logical processors, so the PC stays usable` : `${Math.round(gb)} GB memory leaves room for ${byMem} games` };
}
const defaults = (): Settings => ({ workers: machine().suggestedWorkers, heapMb: 1500, timeoutMinutes: 20, minFreeGb: 3, retention: 'all', belowNormal: true, javaHome: '', viewerPath: '', robotOutput: false, indicators: true, runner: 'direct', author: '', density: 'comfortable', reducedMotion: false, mapView: 'grid', runsView: 'tiles' });
const plain = (s: string) => s.replace(/[\u0000-\u001f]/g, ' ').trim();

export class Service implements Impl {
  readonly pc: PcMeter; readonly bench: Bench; readonly db: Db; readonly snaps: Snapshots; readonly vers: Versions; readonly sched: Scheduler;
  private project_: { id: string; dir: string; det: Detected; info: ProjectInfo } | null = null; private bots_: BotEntry[] = []; private maps_: FoundMap[] = []; private recovered: Boot['recovered'] = null; private preparing: Promise<void> = Promise.resolve();

  constructor(readonly root: string, private host: BaseHost, private desk: Desktop, private version: string, private emit: (t: 'state' | 'results' | 'project') => void) {
    fs.mkdirSync(root, { recursive: true }); fs.rmSync(path.join(root, 'tmp'), { recursive: true, force: true });
    this.db = new Db(path.join(root, 'battlebench.sqlite')); this.snaps = new Snapshots(this.db, root); this.vers = new Versions(this.db, root); this.lib = new Library(this.db); this.bench = new Bench(this.db); this.pc = new PcMeter(() => this.desk.appUse?.() ?? { cpu: 0, memory: 0 }); this.reps = new Replays(this.db, root, host);
    this.sched = new Scheduler(this.db, root, { ...host, mapFile: (j, e) => path.join(this.snaps.mapDir(j.map_id), this.db.get('SELECT name FROM maps WHERE id=?', j.map_id)!.name + season(e.is_demo ? 'demo' : JSON.parse(e.settings).season)!.mapExt), launchFor: (j, e, id, d) => this.launchFor(j, e, id, d) }, () => this.settings(), t => this.emit(t));
  }
  async init(tickMs?: number) { this.recovered = await this.sched.recover(); this.sched.begin(tickMs); const last = this.db.get('SELECT path FROM projects ORDER BY opened_at DESC LIMIT 1'); if (last && fs.existsSync(last.path)) { try { await this.load(last.path); } catch { /* the setup screen will show it */ } } }
  async shutdown() { this.pc.stop(); await this.preparing.catch(() => {}); await this.sched.shutdown(); await this.sched.close(); this.db.close(); }

  boot(): Boot { return { version: this.version, platform: process.platform, dataDir: this.root, settings: this.settings(), machine: machine(), project: this.project_?.info ?? null, recovered: this.recovered }; }

  // ---- project

  async chooseProject() { const d = await this.desk.pickFolder('Choose your Battlecode project folder'); return d ? this.openProject(d) : null; }
  async openProject(dir: string) { const p = path.resolve(dir); if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error('This folder does not exist'); if (inside(p, this.root)) throw new Error('The app keeps its data inside this folder. Choose the Battlecode project itself.'); return this.load(p); }
  openDemo() { return this.load(writeDemoProject(path.join(this.root, 'demo-project'))); }
  async refreshProject() { return this.project_ ? this.load(this.project_.dir) : null; }
  recentProjects() { return this.db.all('SELECT path FROM projects WHERE is_demo=0 ORDER BY opened_at DESC LIMIT 6').map(r => ({ path: r.path as string, season: fs.existsSync(r.path) ? detect(r.path).season : null })); }

  private async load(dir: string): Promise<ProjectInfo> {
    const det = detect(dir), id = short(sha(process.platform === 'win32' ? dir.toLowerCase() : dir)), demo = det.season === 'demo';
    this.db.run('INSERT INTO projects(id,path,is_demo,opened_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET opened_at=excluded.opened_at', id, dir, demo ? 1 : 0, Date.now());
    const row = this.db.get('SELECT * FROM projects WHERE id=?', id)!, commit = gitHead(dir), problems: ProjectInfo['problems'] = [];
    if (det.season && !det.supported) problems.push({ code: 'season', text: det.message, fix: 'Choose a Battlecode 2026 project.' }); if (!det.season) problems.push({ code: 'nogame', text: det.message, fix: 'Choose the folder you normally run gradlew.bat in.' });
    let profile: EngineProfile | null = demo ? this.demoProfile() : row.profile ? JSON.parse(row.profile) : null;
    const cp = det.supported && !demo ? findClasspath(dir, det) : { files: [], problem: null };
    if (profile && !demo && (profile.engineVersion !== det.engineVersion || !profile.classpath.every(f => fs.existsSync(f)) || !fs.existsSync(javaBin(profile.javaHome)))) { profile = null; this.db.run('UPDATE projects SET profile=NULL WHERE id=?', id); }
    if (cp.problem) problems.push({ code: 'engine', text: cp.problem, fix: 'Use "Check with Gradle" and allow downloads, or run a build in the project once.' });
    const info: ProjectInfo = { id, path: dir, name: demo ? 'Demo project' : path.basename(dir), season: det.season, engineVersion: det.engineVersion, clientVersion: det.clientVersion, supported: det.supported, message: det.message, trusted: demo || !!row.trusted_at, isDemo: demo, viewerPath: this.settings().viewerPath || findViewer(dir), profile, problems, git: commit ? { commit, dirty: null } : null };
    this.project_ = { id, dir, det, info };
    this.maps_ = det.supported ? findMaps(dir, det, cp.files[0] ?? null) : []; this.addImportedMaps();
    this.bots_ = det.supported ? findBots(dir, det) : [];
    if (det.supported) this.readNotes(dir);
    if (det.supported && !demo && !info.profile && cp.files.length) { const r = await this.staticProfile(cp.files); if (r.profile) this.setProfile(r.profile); else problems.push({ code: 'java', text: r.error!, fix: `Install a Java ${det.javaMajor} JDK, or choose one in Settings.` }); }
    this.emit('project'); return info;
  }
  private setProfile(p: EngineProfile) { this.project_!.info.profile = p; this.db.run('UPDATE projects SET profile=? WHERE id=?', JSON.stringify(p), this.project_!.id); }
  private demoProfile(): EngineProfile { return { season: 'demo', engineVersion: 'demo 1', clientVersion: null, origin: 'demo', javaHome: '', javaVersion: '', classpath: [], mainClass: '', jvmArgs: [], programArgs: [], engineHash: 'demo-engine-1', notes: ['Invented results. No game is played.'] }; }
  private async jdk(): Promise<{ jdk: Jdk | null; error: string | null }> {
    const need = this.project_!.det.javaMajor, own = this.settings().javaHome, prop = /^\s*org\.gradle\.java\.home\s*=\s*(.+)$/m.exec(tryRead(path.join(this.project_!.dir, 'gradle.properties')))?.[1]?.trim().replaceAll('\\:', ':').replaceAll('\\\\', '\\');
    if (own) { const j = await checkJdk(own); return !j ? { jdk: null, error: 'The Java folder chosen in Settings has no working java' } : !j.javac ? { jdk: null, error: 'The Java folder chosen in Settings is a runtime without javac. Choose a JDK.' } : j.major < need ? { jdk: null, error: `The chosen Java is version ${j.major}, this project needs ${need}` } : { jdk: j, error: null }; }
    const l = await findJdks([prop ?? ''], need), j = l.find(x => x.major >= need && x.javac);
    return j ? { jdk: j, error: null } : { jdk: null, error: l.length ? `Found Java ${[...new Set(l.map(x => x.major))].join(', ')}, but this project needs a Java ${need} JDK` : `No Java ${need} JDK found on this computer` };
  }
  private async staticProfile(files: string[]): Promise<{ profile: EngineProfile | null; error: string | null }> {
    const { jdk, error } = await this.jdk(); if (!jdk) return { profile: null, error }; const d = this.project_!.det;
    return { error: null, profile: this.withHash({ season: d.season!, engineVersion: d.engineVersion!, clientVersion: d.clientVersion, origin: 'static', javaHome: jdk.home, javaVersion: jdk.version, classpath: files, mainClass: d.mainClass ?? 'battlecode.server.Main', jvmArgs: d.jvmArgs, programArgs: ['-c=-'], engineHash: '', notes: ['Read from build.gradle without running it.'] }) };
  }
  private withHash(p: EngineProfile): EngineProfile { return { ...p, engineHash: short(sha(...p.classpath.map(f => sha(fs.readFileSync(f))), p.mainClass, ...p.jvmArgs, ...p.programArgs, p.javaVersion)) }; }
  trustProject(t: boolean) { const p = this.need(); this.db.run('UPDATE projects SET trusted_at=? WHERE id=?', t ? Date.now() : null, p.id); p.info.trusted = t || p.info.isDemo; this.emit('project'); return p.info; }
  async checkEngine(o: { gradle: boolean; online: boolean }) {
    const p = this.need(), fail = (error: string, log = '', needsDownload = false) => ({ project: p.info, error, needsDownload, log });
    if (p.info.isDemo) return { project: p.info, error: null, needsDownload: false, log: '' }; if (!p.det.supported) return fail(p.det.message);
    if (!o.gradle) { const cp = findClasspath(p.dir, p.det); if (cp.problem) return fail(cp.problem); const r = await this.staticProfile(cp.files); if (!r.profile) return fail(r.error!); this.setProfile(r.profile); }
    else {
      if (!p.info.trusted) return fail('Trust this project first. The check runs its build script.');
      const { jdk, error } = await this.jdk(); if (!jdk) return fail(error!);
      const work = path.join(this.root, 'tmp', `probe-${Date.now()}`);
      try {
        const r = await probe(p.dir, work, jdk, o.online); if (!r.ok) return fail(r.error, r.log, r.needsDownload);
        const jars = r.probe.classpath.filter(f => /\.jar$/i.test(f) && fs.existsSync(f)); if (!jars.some(f => /battlecode\d\d-java/.test(f))) return fail('The run task does not use a Battlecode engine jar');
        const j = await checkJdk(r.probe.javaHome) ?? jdk;
        this.setProfile(this.withHash({ season: p.det.season!, engineVersion: p.det.engineVersion!, clientVersion: p.det.clientVersion, origin: 'gradle', javaHome: j.home, javaVersion: j.version, classpath: jars, mainClass: r.probe.mainClass, jvmArgs: r.probe.jvmArgs.filter(a => !a.startsWith('-Dbc.')), programArgs: r.probe.args, engineHash: '', notes: [`Asked the Gradle task ${r.probe.task} (Gradle ${r.probe.gradle}) on a private copy.`] }));
      } finally { await fs.promises.rm(work, { recursive: true, force: true }).catch(() => {}); }
    }
    this.db.run('UPDATE projects SET opened_at=? WHERE id=?', Date.now(), p.id); await this.load(p.dir); return { project: this.project_!.info, error: null, needsDownload: false, log: '' };
  }
  private need() { if (!this.project_) throw new Error('Choose a project first'); return this.project_; }

  // ---- bots, maps, groups

  bots(): BotEntry[] {
    const p = this.project_; if (!p) return []; const info = this.lib.info(p.id), l = new Map(this.db.all('SELECT * FROM bot_labels WHERE project_id=?', p.id).map(r => [r.bot_id as string, r]));
    const imported = this.db.all('SELECT * FROM snapshots WHERE imported=1 AND removed_at IS NULL AND is_demo=?', p.info.isDemo ? 1 : 0).map((r): BotEntry => ({ id: `imp-${r.id}`, package: r.package, displayName: r.name, label: null, kind: 'imported', root: `imported, ${r.origin}`, absRoot: this.snaps.classes(r.id), language: 'java', debug: r.debug, debugReason: 'as it was when imported', contentHash: r.source_hash, files: 0, modified: r.created_at, snapshotId: r.id, problems: [] }));
    return [...this.bots_, ...imported, ...(p.det.supported ? this.vers.bots(this.treeId()) : [])].map(b => { const x = l.get(b.id); return !x ? b : { ...b, label: x.label, displayName: x.label || b.displayName, debug: x.debug ?? b.debug, debugReason: x.debug ? 'set by you' : b.debugReason }; }).map(b => { const i = info.get(b.id); return i ? { ...b, info: i } : b; });
  }
  labelBot(o: { id: string; label: string | null; debug: DebugStatus | null }) { this.db.run('INSERT INTO bot_labels(project_id,bot_id,label,debug) VALUES(?,?,?,?) ON CONFLICT(project_id,bot_id) DO UPDATE SET label=excluded.label, debug=excluded.debug', this.need().id, o.id, o.label ? plain(o.label) || null : null, o.debug); this.emit('project'); }
  async importBot() {
    const p = this.need(), dir = await this.desk.pickFolder('Choose the folder of a bot you trust (with RobotPlayer.java or RobotPlayer.class)'); if (!dir) return null; if (!p.info.profile) throw new Error('Set up the engine first: the bot has to be compiled');
    // the chosen folder may be the package itself or a place above it
    let found: BotEntry[] = [], base = dir; for (let i = 0; i < 4 && !found.length; i++) { found = findBots(base, { ...p.det, srcDirs: ['.', 'src'] }).filter(b => { const at = path.join(b.absRoot, ...b.package.split('.')); return inside(dir, at) || inside(at, dir); }); base = path.dirname(base); }
    const b = found.find(x => !x.problems.length) ?? found[0]; if (!b) throw new Error('No RobotPlayer.java or RobotPlayer.class found in this folder');
    const id = await this.snaps.bot(b, p.info.profile, null, { release: p.det.javaMajor, imported: true, demo: p.info.isDemo }); this.emit('project'); return this.bots().find(x => x.snapshotId === id)!;
  }
  private addImportedMaps() { const s = this.project_?.det.season; if (!s) return; for (const r of this.db.all('SELECT * FROM maps WHERE imported=1')) { const e = JSON.parse(r.data) as MapEntry, f = path.join(this.snaps.mapDir(r.id), r.name + season(s)!.mapExt); if (!this.maps_.some(m => m.entry.id === e.id) && fs.existsSync(f)) this.maps_.push({ entry: e, read: () => fs.readFileSync(f) }); } }
  maps(): MapEntry[] { const t = new Map<string, string[]>(); for (const r of this.db.all('SELECT * FROM map_tags ORDER BY tag')) t.set(r.map_id, [...(t.get(r.map_id) ?? []), r.tag]); return this.maps_.map(m => ({ ...m.entry, tags: t.get(m.entry.id) ?? [] })); }
  async importMaps() {
    const p = this.need(), s = season(p.det.season)!, files = await this.desk.pickFiles('Import maps', s.mapExt.slice(1)); let n = 0;
    for (const f of files) { const b = fs.readFileSync(f), e = mapEntry(b, path.basename(f), 'imported', 'imported', s.id); if (e.problem) throw new Error(`${path.basename(f)}: ${e.problem}`); await this.snaps.map({ entry: e, read: () => b }, s.id); this.db.run('UPDATE maps SET imported=1, data=? WHERE id=?', JSON.stringify(e), e.id); n++; }
    if (n) { this.addImportedMaps(); this.emit('project'); } return n;
  }
  tagMap(o: { id: string; tags: string[] }) { this.db.tx(() => { this.db.run('DELETE FROM map_tags WHERE map_id=?', o.id); for (const t of new Set(o.tags.map(plain).filter(Boolean))) this.db.insert('map_tags', { map_id: o.id, tag: t }); }); this.emit('project'); }
  groups(): Group[] { return this.db.all('SELECT * FROM groups ORDER BY name').map(r => ({ id: r.id, kind: r.kind, name: r.name, members: JSON.parse(r.members), holdout: !!r.holdout })); }
  saveGroup(g: { id: string | null; kind: 'maps' | 'opponents'; name: string; members: string[]; holdout: boolean }) { this.db.run('INSERT INTO groups(id,kind,name,members,holdout) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, members=excluded.members, holdout=excluded.holdout', g.id ?? short(randomUUID().replaceAll('-', '')), g.kind, plain(g.name), JSON.stringify([...new Set(g.members)]), g.holdout ? 1 : 0); return this.groups(); }
  deleteGroup(id: string) { this.db.run('DELETE FROM groups WHERE id=?', id); return this.groups(); }
  presets(): Preset[] { return this.db.all('SELECT * FROM presets ORDER BY created_at DESC').map(r => ({ id: r.id, name: r.name, input: JSON.parse(r.input), createdAt: r.created_at })); }
  savePreset(o: { name: string; input: PlanInput }) { this.db.insert('presets', { id: short(randomUUID().replaceAll('-', '')), name: plain(o.name), input: JSON.stringify(o.input), created_at: Date.now() }); return this.presets(); }
  deletePreset(id: string) { this.db.run('DELETE FROM presets WHERE id=?', id); return this.presets(); }

  // ---- planning

  private runSettings() { const s = this.settings(), p = this.need(); return { season: p.det.season, heapMb: s.heapMb, indicators: s.indicators, robotOutput: s.robotOutput, runner: p.info.isDemo ? 'direct' : s.runner, timeoutMinutes: s.timeoutMinutes, release: p.det.javaMajor }; }
  private runnerNow() { return this.project_?.info.isDemo ? 'direct' : this.settings().runner; }
  private spec(engine: string, map: string, a: string, b: string, runner: string) { return short(sha(engine, map, a, b, runner)); }
  /** a plan for a benchmark takes everything that is compared from the suite, whatever the window sent along */
  private planOf(p: PlanInput): PlanInput { if (!p.suite) return p; const s = this.bench.get(p.suite); if (!s) throw new Error('This benchmark no longer exists'); const m = s.manifest; return { ...p, mode: p.mode === 'compare' ? 'compare' : 'head2head', baselines: p.mode === 'compare' ? p.baselines : [], opponents: m.opponents.map(o => `snap-${o.snapshot}`), maps: m.maps.map(x => x.id), sides: m.sides, purpose: m.purpose, reuse: true, only: undefined }; }
  /** the bots of the project, and any stored build that is named directly */
  private known(ids: string[]): Map<string, BotEntry> { const o = new Map(this.bots().map(b => [b.id, b])); for (const i of ids) if (i.startsWith('snap-') && !o.has(i)) { const r = this.db.get('SELECT * FROM snapshots WHERE id=? AND removed_at IS NULL', i.slice(5)); if (r) { const now = [...o.values()].find(b => b.contentHash === r.source_hash && b.package === r.package); o.set(i, { id: i, package: r.package, displayName: now?.displayName ?? r.name, label: null, kind: 'imported', root: `stored, ${r.origin}`, absRoot: this.snaps.classes(r.id), language: 'java', debug: now?.debug ?? r.debug, debugReason: 'as it was when stored', contentHash: r.source_hash, files: 0, modified: r.created_at, snapshotId: r.id, problems: [] }); } } return o; }
  private storedMaps(ids: string[]): Map<string, MapEntry> { const o = new Map(this.maps_.map(m => [m.entry.id, m.entry])); for (const i of ids) if (!o.has(i)) { const r = this.db.get('SELECT data FROM maps WHERE id=?', i); if (r && fs.existsSync(this.snaps.mapDir(i))) o.set(i, JSON.parse(r.data)); } return o; }
  preview(input: PlanInput): PlanPreview {
    const p = this.planOf(input), pr = this.project_, bots = this.known([...p.baselines, ...p.candidates, ...p.opponents]), maps = p.suite ? this.storedMaps(p.maps) : new Map(this.maps_.map(m => [m.entry.id, m.entry])), suite = p.suite ? this.bench.get(p.suite)!.manifest : null, issues: Issue[] = [], err = (code: string, text: string, fix?: string) => issues.push({ level: 'error', code, text, fix }), warn = (code: string, text: string, fix?: string) => issues.push({ level: 'warning', code, text, fix });
    if (!pr) err('project', 'No project is open.', 'Choose a project folder.'); else if (!pr.info.supported) err('season', pr.info.message);
    else { if (!pr.info.profile) err('engine', 'The engine is not set up yet.', 'Open Settings and check the engine.'); if (!pr.info.trusted) err('trust', 'You have not trusted this project yet. Running a game runs the code of its bots.', 'Trust the project first.'); }
    const rr = p.mode === 'roundrobin', cmp = p.mode === 'compare', all = [...new Set([...p.baselines, ...p.candidates, ...p.opponents])];
    if (cmp && !p.baselines.length) err('baseline', 'Choose at least one baseline.'); if (!p.candidates.length || rr && p.candidates.length < 2) err('candidate', rr ? 'Choose at least two bots.' : cmp ? 'Choose at least one candidate.' : 'Choose your bot.');
    if (!rr && !p.opponents.length) err('opponent', 'Choose at least one opponent.'); if (!p.maps.length) err('maps', 'Choose at least one map.'); if (!p.sides.length) err('sides', 'Choose at least one starting side.'); if (p.mode === 'quick' && (p.candidates.length !== 1 || p.opponents.length !== 1)) err('quick', 'A quick match has exactly one bot on each side.');
    for (const id of all) { const b = bots.get(id); if (!b) err('gone', 'A chosen bot is no longer in the project.', 'Refresh the project and choose again.'); else { for (const x of b.problems) err('bot', `${b.displayName}: ${x}`); if (b.snapshotId && !fs.existsSync(this.snaps.classes(b.snapshotId))) err('bot', `${b.displayName}: its stored files were cleaned up.`); } }
    for (const id of p.maps) { const m = maps.get(id); if (!m) err('gone', 'A chosen map is no longer available.', 'Refresh the project and choose again.'); else if (m.problem) err('map', `${m.name}: ${m.problem}`, 'Take this map out of the selection.'); }
    const same = p.baselines.filter(b => p.candidates.includes(b)); if (cmp && same.length) err('same', `${same.map(b => bots.get(b)?.displayName).join(', ')} is both baseline and candidate.`, 'Identical builds always get identical results.');
    for (const b of cmp ? p.baselines : []) for (const c of p.candidates) { const x = bots.get(b), y = bots.get(c); if (x && y && b !== c && x.contentHash === y.contentHash && x.package === y.package) warn('identical', `${x.displayName} and ${y.displayName} have the same content.`); }
    if (!rr) for (const s of [...p.baselines, ...p.candidates]) if (p.opponents.includes(s)) warn('self', `${bots.get(s)?.displayName} also plays against itself.`);
    const kinds = new Set(all.map(i => bots.get(i)?.debug)); if (kinds.has('debug') && kinds.has('competition')) warn('mixed', 'Debug and competition builds are mixed. Debug output costs bytecode and can change how a bot plays.', 'Compare builds of the same kind.');
    const unknown = all.filter(i => bots.get(i)?.debug === 'unknown').length; if (unknown) issues.push({ level: 'info', code: 'unknown', text: `${unknown} chosen ${unknown === 1 ? 'build is' : 'builds are'} not labelled as debug or competition.`, fix: 'You can label them in the Bot library.' });
    const m = machine(), s = this.settings(), mem = p.workers * (s.heapMb * 1.25) / 1024; if (p.workers > m.maxWorkers) warn('workers', `${p.workers} workers are more than this computer can feed (${m.logical} logical processors, ${m.memoryGb} GB).`); else if (!pr?.info.isDemo && mem > m.memoryGb * 0.85) warn('memory', `${p.workers} games may use about ${Math.round(mem)} GB of ${m.memoryGb} GB memory.`, 'Use fewer workers or less memory per game.');
    if (suite) { if (pr?.info.profile && pr.info.profile.engineHash !== suite.engine) err('suite', `This benchmark was made with engine ${suite.engineVersion} and another set-up than the present one.`, 'Make a copy of the benchmark for the present engine. Results of the two are kept apart.'); if (this.runnerNow() !== suite.runner) err('suite', 'This benchmark was made with the other runner.', 'Change the runner in Settings, or copy the benchmark.'); for (const i of [...p.baselines, ...p.candidates]) { const b = bots.get(i); if (b && suite.opponents.some(o => b.snapshotId === o.snapshot || o.hash === b.contentHash && o.package === b.package)) err('self', `${b.displayName} is one of the opponents of this benchmark. It cannot play against itself.`); } }
    const hold = new Set(this.groups().filter(g => g.kind === 'maps' && g.holdout).flatMap(g => g.members)), used = p.maps.filter(i => hold.has(i));
    if (used.length && p.purpose !== 'holdout') warn('holdout', `${used.length} of the chosen maps belong to a holdout set.`, 'Mark this experiment as a holdout check, or leave these maps out.');
    if (p.purpose === 'holdout' && p.maps.length) { const n = this.db.get(`SELECT COUNT(DISTINCT j.experiment_id) n FROM jobs j JOIN experiments e ON e.id=j.experiment_id WHERE j.map_id IN (${p.maps.map(() => '?').join(',')}) AND e.is_demo=?`, ...p.maps, pr?.info.isDemo ? 1 : 0)!.n; if (n) warn('holdout-used', `These maps were already used in ${n} earlier ${n === 1 ? 'experiment' : 'experiments'}. They are not a clean holdout any more.`); }
    if (cmp && p.maps.length > 0 && p.maps.length < 8 && !p.only) issues.push({ level: 'info', code: 'few', text: `${p.maps.length} ${p.maps.length === 1 ? 'map is' : 'maps are'} good for a quick check, but too few to say which version is better in general.` });
    const bad = issues.some(i => i.level === 'error' && ['baseline', 'candidate', 'opponent', 'maps', 'sides', 'quick'].includes(i.code)), jobs = bad ? [] : buildJobs(p), c = bad ? { games: 0, pairs: 0 } : countPlan(p);
    if (!bad && jobs.length !== c.games) err('count', `Internal check failed: ${jobs.length} games scheduled, ${c.games} expected.`);
    // earlier identical games, as far as they can be recognised before freezing
    const snapOf = (id: string) => { const b = bots.get(id); return !b ? null : b.snapshotId ?? this.db.get('SELECT id FROM snapshots WHERE bot_id=? AND source_hash=? AND removed_at IS NULL ORDER BY created_at DESC LIMIT 1', id, b.contentHash)?.id ?? (b.kind === 'saved' ? this.vers.snapshotOf(id) : null); }, snap = new Map(all.map(i => [i, snapOf(i) as string | null])), eng = pr?.info.profile?.engineHash ?? '', known = new Set((p.suite ? this.db.all("SELECT DISTINCT j.spec_key FROM jobs j JOIN experiments e ON e.id=j.experiment_id WHERE j.status='done' AND j.result_attempt IS NOT NULL AND e.purpose=?", p.purpose) : this.db.all("SELECT DISTINCT spec_key FROM jobs WHERE status='done' AND result_attempt IS NOT NULL")).map(r => r.spec_key as string)), runner = pr ? this.runSettings().runner : 'direct', special = p.mode === 'calibration' || p.mode === 'parity';
    const seen = jobs.map(j => { const a = snap.get(j.a), b = snap.get(j.b); return !special && !!a && !!b && known.has(this.spec(eng, j.mapId, a, b, runner!)); }), dup = seen.filter(Boolean).length;
    if (dup && !p.reuse) warn('duplicate', `${dup} of these games were already played with identical inputs. The engine is deterministic, so playing them again adds no evidence.`, 'Reuse the earlier results.');
    const reused = p.reuse ? dup : 0, starts = jobs.length - reused, h = this.db.get("SELECT AVG(a.seconds) s, AVG(a.bytes) b, COUNT(*) n FROM attempts a JOIN experiments e ON e.id=a.experiment_id WHERE a.state='done' AND e.is_demo=?", pr?.info.isDemo ? 1 : 0)!, perMap = new Map(this.db.all("SELECT j.map_id m, AVG(a.seconds) s FROM attempts a JOIN jobs j ON j.id=a.job_id WHERE a.state='done' GROUP BY j.map_id").map(r => [r.m as string, r.s as number]));
    const work = jobs.reduce((t, j, i) => t + (p.reuse && seen[i] ? 0 : perMap.get(j.mapId) ?? h.s ?? 0), 0), each = h.n >= 5 ? h.b : pr?.info.isDemo ? 1000 : 700000, keep = p.retention === 'none' ? 0.02 : 1, longest = Math.max(0, ...jobs.map(j => perMap.get(j.mapId) ?? h.s ?? 0));
    const w = runner === 'gradle' || p.mode === 'parity' ? 1 : Math.max(1, Math.min(p.workers, starts || 1)), name = (id: string) => bots.get(id)?.displayName ?? '?', pairNo = new Map<string, number>(); for (const j of jobs) if (!pairNo.has(j.pairKey)) pairNo.set(j.pairKey, pairNo.size + 1);
    return { games: jobs.length, pairs: c.pairs, maps: new Set(jobs.map(j => j.mapId)).size, opponents: rr ? p.candidates.length : p.opponents.length, versions: cmp ? p.baselines.length + p.candidates.length : p.candidates.length, sides: p.sides, seedSettings: 1, workers: w,
      diskBytes: Math.round(starts * each * keep + all.length * 1e6), diskBasis: h.n >= 5 ? `measured over ${h.n} games` : 'rough guess, nothing measured yet', etaSeconds: h.n ? Math.max(longest, work / w) : null, etaBasis: h.n ? `from ${h.n} measured ${h.n === 1 ? 'game' : 'games'}` : 'no measured games yet', reused, starts, issues,
      schedule: jobs.map((j, i) => ({ seq: j.seq + 1, a: name(j.a), b: name(j.b), map: maps.get(j.mapId)?.name ?? '?', mapId: j.mapId, side: j.side, version: p.mode === 'parity' ? ['Direct', 'Gradle'][j.stage] : j.version ?? '', opponent: name(j.opponent), pair: String(pairNo.get(j.pairKey)), reused: p.reuse && seen[i], stage: j.stage })) };
  }

  /** The numbers on the button are the approval. If they no longer fit, nothing starts. */
  start(o: { plan: PlanInput; games: number; starts: number }): string {
    o = { ...o, plan: this.planOf(o.plan) }; const pre = this.preview(o.plan), bad = pre.issues.find(i => i.level === 'error'); if (bad) throw new Error(bad.text);
    if (pre.games !== o.games || pre.starts !== o.starts) throw new Error(`The schedule changed: it now has ${pre.games} games. Look at it again before starting.`);
    const p = this.need(), id = short(randomUUID().replaceAll('-', '')), rs = this.runSettings();
    if (o.plan.mode !== 'calibration' && o.plan.mode !== 'parity') this.saveSettings({ workers: o.plan.workers });
    this.db.insert('experiments', { id, name: plain(o.plan.name) || this.autoName(o.plan), mode: o.plan.mode, purpose: o.plan.purpose, status: 'preparing', input: JSON.stringify(o.plan), settings: JSON.stringify(rs), project_id: p.id, is_demo: p.info.isDemo ? 1 : 0, created_at: Date.now(), change_summary: o.plan.changeSummary });
    this.preparing = this.preparing.then(() => this.prepare(id, o.plan, o.starts, rs)); this.emit('results'); return id;
  }
  private autoName(p: PlanInput) { const n = new Map(this.bots().map(b => [b.id, b.displayName])), l = (x: string[]) => x.slice(0, 2).map(i => n.get(i)).join(', ') + (x.length > 2 ? ` +${x.length - 2}` : ''); return p.mode === 'compare' ? `${l(p.candidates)} against ${l(p.baselines)}` : p.mode === 'roundrobin' ? `Round robin: ${l(p.candidates)}` : p.mode === 'calibration' ? 'Speed test' : p.mode === 'parity' ? 'Runner check' : `${l(p.candidates)} v ${l(p.opponents)}`; }
  private async prepare(id: string, plan: PlanInput, approved: number, rs: ReturnType<Service['runSettings']>) {
    const say = (s: string | null) => { this.sched.prepare = s; this.emit('state'); }, p = this.need();
    try {
      const git = await gitState(p.dir, p.info.git);
      say('Copying the engine'); const engine = await this.snaps.engine(p.info.profile!), bots = this.known([...plan.baselines, ...plan.candidates, ...plan.opponents]), ids = [...new Set([...plan.baselines, ...plan.candidates, ...plan.opponents])], snap = new Map<string, string>();
      if (!p.info.isDemo && (rs.runner === 'gradle' || plan.mode === 'parity')) { const d = this.gradleDir(engine.engineHash); if (!fs.existsSync(path.join(d, 'build.gradle')) && !fs.existsSync(path.join(d, 'build.gradle.kts'))) { say('Copying the project for the Gradle runner'); await copyProject(p.dir, d); fs.rmSync(path.join(d, 'src'), { recursive: true, force: true }); fs.rmSync(path.join(d, 'maps'), { recursive: true, force: true }); } }
      for (const [i, b] of ids.entries()) { const e = bots.get(b)!; say(`Freezing ${e.displayName} (${i + 1} of ${ids.length})`); if (e.kind === 'saved') this.vers.verified(e.id); const sid = await this.snaps.bot(e, engine, e.kind === 'saved' ? null : git, { release: rs.release, demo: p.info.isDemo }); snap.set(b, sid); if (e.kind === 'saved') this.vers.linked(e.id, sid, null); }
      if (plan.mode === 'compare') for (const b of plan.baselines) for (const c of plan.candidates) if (snap.get(b) === snap.get(c)) throw new Error(`${bots.get(b)!.displayName} and ${bots.get(c)!.displayName} compile to exactly the same program. There is nothing to compare.`);
      if (plan.suite) { const s = this.bench.get(plan.suite)!.manifest; if (engine.engineHash !== s.engine) throw new Error('The engine is not the one of this benchmark any more.'); for (const b of [...plan.baselines, ...plan.candidates]) if (s.opponents.some(x => x.snapshot === snap.get(b))) throw new Error(`${bots.get(b)!.displayName} is one of the opponents of this benchmark.`); }
      const need = new Set(plan.maps); for (const m of this.maps_) if (need.has(m.entry.id)) await this.snaps.map(m, rs.season!); say('Writing the schedule');
      const jobs = buildJobs(plan), rows = jobs.map(j => { const a = snap.get(j.a)!, b = snap.get(j.b)!, runner = plan.mode === 'parity' ? ['direct', 'gradle'][j.stage] : rs.runner, spec_key = this.spec(engine.engineHash, j.mapId, a, b, runner); return { id: randomUUID(), experiment_id: id, seq: j.seq, subject: snap.get(j.subject)!, opponent: snap.get(j.opponent)!, version: j.version, map_id: j.mapId, side: j.side, a, b, pair_key: `${snap.get(j.opponent)}|${j.mapId}|${j.side}`, spec_key, status: 'pending', stage: j.stage, runner } as Row; });
      this.db.tx(() => {
        if (this.db.get('SELECT status FROM experiments WHERE id=?', id)?.status !== 'preparing') throw new Error('Cancelled');
        for (const r of rows) { if (plan.reuse) { const e = plan.suite ? this.db.get("SELECT j.result_attempt FROM jobs j JOIN experiments x ON x.id=j.experiment_id WHERE j.spec_key=? AND j.status='done' AND j.result_attempt IS NOT NULL AND x.purpose=? LIMIT 1", r.spec_key, plan.purpose) : this.db.get("SELECT result_attempt FROM jobs WHERE spec_key=? AND status='done' AND result_attempt IS NOT NULL LIMIT 1", r.spec_key); if (e) { r.status = 'done'; r.result_attempt = e.result_attempt; r.reused = 1; } } this.db.insert('jobs', r); }
        const starts = rows.filter(r => r.status === 'pending').length; if (starts > approved) throw new Error(`This now needs ${starts} game starts, but you approved ${approved}. The bots changed in between.`);
        this.db.insert('approvals', { experiment_id: id, starts: approved, kind: 'start', at: Date.now() });
        this.db.run("UPDATE experiments SET status='running', engine_id=? WHERE id=?", engine.engineHash, id);
      });
      this.project_ && (this.bots_ = findBots(p.dir, p.det));
    } catch (e) { const m = e instanceof CompileError ? `${e.message}\n${e.log}` : e instanceof Error ? e.message : String(e); this.db.run("UPDATE experiments SET status='failed', message=?, ended_at=? WHERE id=?", `${m}\nNo game was started.`, Date.now(), id); }
    say(null); this.emit('results'); void this.sched.tick();
  }
  private gradleDir(h: string) { return path.join(this.root, 'gradle', h); }
  private launchFor(job: Row, exp: Row, attemptId: string, dir: string): Launch {
    const s = JSON.parse(exp.settings), se = season(exp.is_demo ? 'demo' : s.season)!, prof = JSON.parse(this.db.get('SELECT profile FROM engines WHERE id=?', exp.engine_id)!.profile) as EngineProfile, pk = (i: string) => this.db.get('SELECT package FROM snapshots WHERE id=?', i)!.package as string, map = this.db.get('SELECT name FROM maps WHERE id=?', job.map_id)!.name as string;
    for (const i of [job.a, job.b]) if (!fs.existsSync(this.snaps.classes(i))) throw new Error('the frozen files of a bot were cleaned up');
    if (!exp.is_demo) { if (!fs.existsSync(javaBin(prof.javaHome))) { const now = this.project_?.info.profile; if (now && now.javaVersion === prof.javaVersion) prof.javaHome = now.javaHome; else throw new Error(`Java ${prof.javaVersion}, used for this experiment, is no longer installed`); } }
    const spec: LaunchSpec = { attemptId, dir, profile: prof, a: { package: pk(job.a), classes: this.snaps.classes(job.a) }, b: { package: pk(job.b), classes: this.snaps.classes(job.b) }, map: { name: map, dir: this.snaps.mapDir(job.map_id), id: job.map_id }, heapMb: s.heapMb, indicators: s.indicators, robotOutput: s.robotOutput };
    if (job.runner !== 'gradle' || exp.is_demo) return se.launch(spec);
    // the project's own run task, on its private copy, one game at a time
    const g = this.gradleDir(exp.engine_id), md = path.join(g, 'maps'); rmSync(md, { recursive: true, force: true }); mkdirSync(md, { recursive: true }); copyFileSync(path.join(spec.map.dir, map + se.mapExt), path.join(md, map + se.mapExt));
    return { runtime: 'java', file: javaBin(prof.javaHome), cwd: g, args: ['-Xmx64m', `-Dbattlebench.attempt=${attemptId}`, '-Dorg.gradle.appname=gradlew', '-classpath', path.join('gradle', 'wrapper', 'gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain', '--no-daemon', '--offline', '--console=plain', 'run', `-PteamA=${spec.a.package}`, `-PteamB=${spec.b.package}`, `-PclassLocationA=${relTo(g, spec.a.classes)}`, `-PclassLocationB=${relTo(g, spec.b.classes)}`, `-Pmaps=${map}`, `-Preplay=${relTo(g, path.join(dir, 'match.partial' + se.replayExt))}`] };
  }

  // ---- benchmarks

  suites() { return this.project_ ? this.bench.list(this.project_.id) : []; }
  suiteMaps(o: { purpose: Purpose }): { ok: string[]; out: { name: string; why: string }[] } {
    const p = this.need(), all = this.bench.list(p.id), demo = p.info.isDemo ? 1 : 0, held = new Set([...this.groups().filter(g => g.kind === 'maps' && g.holdout).flatMap(g => g.members), ...all.filter(s => s.manifest.purpose === 'holdout').flatMap(s => s.manifest.maps.map(m => m.id))]), tuned = new Set([...all.filter(s => s.manifest.purpose === 'tuning').flatMap(s => s.manifest.maps.map(m => m.id)), ...this.db.all("SELECT DISTINCT j.map_id m FROM jobs j JOIN experiments e ON e.id=j.experiment_id WHERE e.is_demo=? AND j.status='done' AND e.purpose='tuning'", demo).map(r => r.m as string)]), ok: string[] = [], out: { name: string; why: string }[] = [];
    for (const { entry: m } of this.maps_) { const why = m.problem ? m.problem : o.purpose === 'tuning' && held.has(m.id) ? 'kept for a holdout check' : o.purpose === 'holdout' && tuned.has(m.id) ? 'already used for tuning' : null; if (why) out.push({ name: m.name, why }); else ok.push(m.id); } return { ok, out };
  }
  async createSuite(o: Parameters<Impl['createSuite']>[0]): Promise<string> {
    const p = this.need(), prof = p.info.profile; if (!prof) throw new Error('Set up the engine first.'); if (!p.info.trusted) throw new Error('Trust this project first.'); const ids = [...new Set([...o.opponents, ...(o.plan ? [o.plan.baseline, o.plan.candidate] : [])])], bots = this.known(ids), rs = this.runSettings(), free = this.suiteMaps(o), ok = new Set(free.ok), entries = new Map(this.maps_.map(m => [m.entry.id, m])), bad = o.maps.find(i => !ok.has(i)); if (bad) throw new Error(`${entries.get(bad)?.entry.name ?? 'A chosen map'}: ${free.out.find(x => x.name === entries.get(bad)?.entry.name)?.why ?? 'no longer in the project'}`);
    const git = await gitState(p.dir, p.info.git), engine = await this.snaps.engine(prof), snap = new Map<string, string>(); for (const i of ids) { const b = bots.get(i); if (!b) throw new Error('A chosen bot is no longer in the project.'); if (b.kind === 'saved') this.vers.verified(b.id); snap.set(i, await this.snaps.bot(b, engine, b.kind === 'saved' ? null : git, { release: rs.release, demo: p.info.isDemo })); }
    const seen = new Map<string, string>(); for (const i of o.opponents) { const s = snap.get(i)!, was = seen.get(s); if (was && was !== i) throw new Error(`${bots.get(was)!.displayName} and ${bots.get(i)!.displayName} are the same build. Take one of them out.`); seen.set(s, i); } if (o.plan) { const a = snap.get(o.plan.baseline)!, b = snap.get(o.plan.candidate)!; if (a === b) throw new Error('Baseline and candidate are the same build.'); for (const s of [a, b]) if (seen.has(s)) throw new Error(`${bots.get(seen.get(s)!)!.displayName} cannot be tested and be an opponent in the same benchmark.`); }
    const g = strata(this.maps_.map(m => m.entry).filter(m => !m.problem)), maps = [...new Set(o.maps)].map(i => entries.get(i)!); for (const m of maps) await this.snaps.map(m, rs.season!); if (o.clonedFrom && !this.bench.get(o.clonedFrom)) throw new Error('The benchmark this was copied from no longer exists');
    const m: Manifest = { format: 1, method: METHOD, season: rs.season!, engine: engine.engineHash, engineVersion: engine.engineVersion, runner: rs.runner!, purpose: o.purpose, size: o.size, maps: maps.map(({ entry: x }) => ({ id: x.id, name: x.name, width: x.width, height: x.height, stratum: g.get(x.id) ?? 'medium' })), opponents: [...seen].map(([s, i]) => { const b = bots.get(i)!; return { snapshot: s, name: b.displayName, package: b.package, hash: b.contentHash, debug: b.debug }; }), sides: o.sides, seeds: 'one, fixed by the map file', weighting: 'sides, then opponents, then maps, all equal', score: 'win 1, draw 0.5, loss 0', selectionSeed: o.selectionSeed, excludedMaps: free.out, policy: { ...POLICY, margin: o.margin }, plan: o.plan && { baseline: snap.get(o.plan.baseline)!, baselineName: bots.get(o.plan.baseline)!.displayName, candidate: snap.get(o.plan.candidate)!, candidateName: bots.get(o.plan.candidate)!.displayName }, clonedFrom: o.clonedFrom };
    const id = short(randomUUID().replaceAll('-', '')); this.bench.add(p.id, id, plain(o.name), m); this.emit('project'); return id;
  }
  editSuite(o: { id: string; name?: string; hidden?: boolean }) { this.bench.edit(o.id, { ...o, name: o.name && plain(o.name) }); return this.suites(); }
  pinChampion(o: { snapshot: string | null; note: string }) { this.bench.pin(this.need().id, o.snapshot, plain(o.note)); this.emit('project'); }
  async leaderboard(id: string): Promise<Leaderboard> {
    const p = this.need(), s = this.bench.get(id); if (!s) throw new Error('This benchmark no longer exists'); const builds = this.bench.builds(s, this.bots(), this.tree(), p.info.isDemo), opened = this.bench.look(s, builds.reduce((a, b) => a + b.cells.length, 0)), champions = this.bench.champions(p.id), suite = { ...s, opened };
    return { suite, rows: await this.host.standings({ manifest: s.manifest, suite: s.id, builds, champion: champions[0]?.snapshot ?? null, opened }), champions, engineMatches: p.info.profile?.engineHash === s.manifest.engine, duels: this.bench.duels(builds.filter(b => b.owner !== 'reference').map(b => b.snapshot), p.info.isDemo) };
  }

  // ---- running

  runner() { return this.sched.state(!!this.project_?.info.isDemo); }
  queue(id: string) { return this.sched.queue(id); }
  control(o: { action: 'pause' | 'resume' | 'drain' | 'cancelPending' | 'stopAll'; experimentId: string }) { const e = this.db.get('SELECT status FROM experiments WHERE id=?', o.experimentId); if (!e) throw new Error('Unknown experiment'); if (e.status === 'preparing') { if (o.action === 'stopAll' || o.action === 'cancelPending') this.db.run("UPDATE experiments SET status='cancelled', message='Cancelled before any game started', ended_at=? WHERE id=?", Date.now(), o.experimentId); return; } if (!['running', 'paused', 'draining'].includes(e.status)) throw new Error('This experiment has already ended'); this.sched[o.action](o.experimentId); }
  cancelJob(id: string) { this.sched.cancelJob(id); }
  prioritize(ids: string[]) { this.sched.prioritize(ids); }
  retry(o: { jobs: string[]; starts: number }) { if (o.jobs.length !== o.starts) throw new Error('The number of retries does not match what you approved'); return this.sched.retry(o.jobs); }
  setWorkers(n: number) { return this.saveSettings({ workers: n }); }
  logs(jobId: string) {
    const j = this.db.get('SELECT * FROM jobs WHERE id=?', jobId); if (!j) throw new Error('Unknown game'); const at = this.db.all('SELECT * FROM attempts WHERE job_id=? ORDER BY n DESC', jobId), src = at.length || !j.result_attempt ? at : this.db.all('SELECT * FROM attempts WHERE id=?', j.result_attempt), e = this.db.get('SELECT * FROM experiments WHERE id=?', j.experiment_id)!, clean = redactor([this.root], false).f;
    const attempts = src.map(a => ({ n: a.n, kind: a.kind, state: a.state, exitCode: a.exit_code, error: a.error, startedAt: a.started_at, seconds: a.seconds, pid: a.pid, stdout: readTail(path.join(a.dir, 'stdout.log'), 20000), stderr: readTail(path.join(a.dir, 'stderr.log'), 20000) })), m = this.db.get('SELECT name FROM maps WHERE id=?', j.map_id)!.name, n = (i: string) => this.db.get('SELECT name FROM snapshots WHERE id=?', i)!.name, l = attempts[0];
    return { attempts, dir: src[0] && fs.existsSync(src[0].dir) ? src[0].dir as string : null, diagnostics: clean([`Battlebench ${this.version} on ${process.platform}, ${e.engine_id} engine`, `Game ${j.seq + 1}: ${n(j.a)} (A) v ${n(j.b)} (B) on ${m}, runner ${j.runner}`, ...(l ? [`Attempt ${l.n}: ${l.state}, exit code ${l.exitCode ?? 'none'}, ${l.seconds?.toFixed(1) ?? '?'} s`, l.error ?? '', '--- errors', l.stderr.slice(-3000), '--- output', l.stdout.slice(-3000)] : ['No attempt yet'])].join('\n')) };
  }
  private attemptDir(jobId: string) { const j = this.db.get('SELECT result_attempt FROM jobs WHERE id=?', jobId), a = this.db.get('SELECT * FROM attempts WHERE id=?', j?.result_attempt ?? '') ?? this.db.get('SELECT * FROM attempts WHERE job_id=? ORDER BY n DESC LIMIT 1', jobId); return a && inside(this.root, a.dir) && fs.existsSync(a.dir) ? a : null; }
  async openFolder(jobId: string) { const a = this.attemptDir(jobId); if (!a) throw new Error('There are no files for this game any more'); const e = await this.desk.openPath(a.dir); if (e) throw new Error(e); }
  copyReplayPath(jobId: string) { const a = this.attemptDir(jobId), f = a && this.replayFile(a); if (!f) throw new Error('This game has no stored replay'); this.desk.copy(f); }
  revealReplay(jobId: string) { const a = this.attemptDir(jobId), f = a && this.replayFile(a); if (!f) throw new Error('This game has no stored replay'); this.desk.reveal(f); }
  private replayFile(a: Row): string | null { for (const s of ['bc26', 'demo']) { const f = path.join(a.dir, 'match' + season(s)!.replayExt); if (a.replay && fs.existsSync(f)) return f; } return null; }
  /** Remembers where the client was, so that replays opened without the project look right as well. */
  async clientArt() { const here = [this.project_ && !this.project_.info.isDemo ? findViewer(this.project_.dir) : null, this.settings().viewerPath || null, this.db.meta('client') || null].find(f => f && fs.existsSync(f)); if (!here) return null; const a = await this.host.art(here).catch(() => ({})); if (!Object.keys(a).length) return null; if (this.db.meta('client') !== here) this.db.setMeta('client', here); return a; }
  pcUse() { return this.pc.read(this.sched.slots.flatMap(s => s.pid ? [s.pid] : [])); }
  openViewer() {
    const v = this.settings().viewerPath || this.project_?.info.viewerPath; if (this.project_?.info.isDemo) return { ok: false, message: 'Demo results have no viewer. They are not real games.' }; if (!v || !fs.existsSync(v)) return { ok: false, message: 'The official viewer was not found. In the project folder run "gradlew.bat unpackClient", or choose the viewer in Settings.' };
    if (!this.project_?.info.trusted && !this.settings().viewerPath) return { ok: false, message: 'Trust the project first. The viewer is a program inside it.' }; this.desk.launch(v); return { ok: true, message: 'The viewer cannot be told which file to open. Drag the replay from the folder into it, or use Queue > Add.' };
  }

  // ---- results

  experiments(): ExperimentRow[] {
    return this.db.all('SELECT * FROM experiments ORDER BY created_at DESC').map(e => {
      const n = this.db.get("SELECT COUNT(*) n, SUM(status='done') d, SUM(status IN ('error','timeout','interrupted')) x, COUNT(DISTINCT map_id) m FROM jobs WHERE experiment_id=?", e.id)!, who = this.db.all("SELECT DISTINCT 'o' k, s.name, j.opponent id FROM jobs j JOIN snapshots s ON s.id=j.opponent WHERE experiment_id=? UNION SELECT DISTINCT COALESCE(j.version,'s'), s.name, j.subject FROM jobs j JOIN snapshots s ON s.id=j.subject WHERE experiment_id=?", e.id, e.id), pick = (k: string) => who.filter(w => w.k === k), i = JSON.parse(e.input) as PlanInput, b = pick('baseline')[0], c = pick('candidate')[0];
      return { id: e.id, name: e.name, mode: e.mode, purpose: e.purpose, status: e.status, createdAt: e.created_at, endedAt: e.ended_at, tookSeconds: e.active_ms > 0 ? e.active_ms / 1000 : null, games: n.n, done: n.d ?? 0, errors: n.x ?? 0, approved: this.db.get('SELECT COALESCE(SUM(starts),0) n FROM approvals WHERE experiment_id=?', e.id)!.n, starts: this.db.get('SELECT COUNT(*) n FROM attempts WHERE experiment_id=?', e.id)!.n, baselines: pick('baseline').map(w => w.name), candidates: [...pick('candidate'), ...pick('s')].map(w => w.name), opponents: pick('o').map(w => w.name), maps: n.m, sides: i.sides, isDemo: !!e.is_demo, delta: b && c ? compare(this.rows(e.id), b.id, c.id).delta : null, changeSummary: e.change_summary, engineVersion: e.engine_id ? JSON.parse(this.db.get('SELECT profile FROM engines WHERE id=?', e.engine_id)?.profile ?? '{}').engineVersion ?? '' : '' };
    });
  }
  private static ROWS = `SELECT j.*, m.name map_name, s.name sname, o.name oname, sa.debug da, sb.debug db, r.winner, r.rounds, r.reason, r.seconds, r.replay, (SELECT COUNT(*) FROM attempts x WHERE x.job_id=j.id) n, (SELECT error FROM attempts x WHERE x.job_id=j.id ORDER BY x.n DESC LIMIT 1) err
    FROM jobs j JOIN maps m ON m.id=j.map_id JOIN snapshots s ON s.id=j.subject JOIN snapshots o ON o.id=j.opponent JOIN snapshots sa ON sa.id=j.a JOIN snapshots sb ON sb.id=j.b LEFT JOIN attempts r ON r.id=j.result_attempt`;
  private row = (r: Row): GameRow => ({ jobId: r.id, experimentId: r.experiment_id, seq: r.seq, subject: r.subject, subjectName: r.sname, version: r.version, opponent: r.opponent, opponentName: r.oname, mapId: r.map_id, mapName: r.map_name, side: r.side, pairKey: r.pair_key, status: r.status, outcome: r.status !== 'done' || !r.winner ? null : r.winner === 'none' ? 'draw' : r.winner === r.side ? 'win' : 'loss', rounds: r.rounds, reason: r.reason, seconds: r.seconds, attempts: r.n, retries: Math.max(0, r.n - 1), reused: !!r.reused, replay: !!r.replay, error: r.status === 'done' ? null : r.err, debugA: r.da, debugB: r.db });
  rows(id: string): GameRow[] { return this.db.all(`${Service.ROWS} WHERE j.experiment_id=? ORDER BY j.seq`, id).map(this.row); }
  results(id: string): ResultsData {
    const experiment = this.experiments().find(e => e.id === id); if (!experiment) throw new Error('This experiment no longer exists'); const e = this.db.get('SELECT * FROM experiments WHERE id=?', id)!, rows = this.rows(id), eng = e.engine_id ? JSON.parse(this.db.get('SELECT profile FROM engines WHERE id=?', e.engine_id)!.profile) as EngineProfile : null, groups = this.groups().filter(g => g.kind === 'maps');
    const snapshots = this.db.all('SELECT * FROM snapshots WHERE id IN (SELECT subject FROM jobs WHERE experiment_id=? UNION SELECT opponent FROM jobs WHERE experiment_id=?)', id, id).map(s => { const g = s.git ? JSON.parse(s.git) : null; return { id: s.id, name: s.name, package: s.package, hash: s.artifact_hash, debug: s.debug, origin: s.origin, createdAt: s.created_at, commit: g?.commit ?? null, dirty: g?.dirty ?? null, available: fs.existsSync(this.snaps.classes(s.id)) }; });
    return { experiment, rows, snapshots, engine: eng && { version: eng.engineVersion, java: eng.javaVersion, hash: eng.engineHash, origin: eng.origin }, retries: this.db.get("SELECT COUNT(*) n FROM attempts WHERE experiment_id=? AND kind='retry'", id)!.n, message: e.message, holdoutMaps: [...new Set(groups.filter(g => g.holdout).flatMap(g => g.members))], parity: e.mode === 'parity' ? this.parity(id) : null, mapGroups: groups };
  }
  private parity(id: string) {
    const j = this.db.all('SELECT j.stage, j.map_id, j.side, a.* FROM jobs j LEFT JOIN attempts a ON a.id=j.result_attempt WHERE j.experiment_id=? ORDER BY j.stage', id), lines: string[] = []; let match = j.length > 1;
    for (const d of j.filter(x => x.stage === 0)) { const g = j.find(x => x.stage === 1 && x.map_id === d.map_id && x.side === d.side); if (!d.state || !g?.state) { match = false; lines.push('One of the two games has no result yet.'); continue; } for (const [k, x, y] of [['Winner', d.winner, g.winner], ['Rounds', d.rounds, g.rounds], ['Reason', d.reason, g.reason]] as const) { lines.push(`${k}: ${x} / ${y}${x === y ? '' : '  DIFFERENT'}`); if (x !== y) match = false; } const a = this.digest(d), b = this.digest(g); if (a && b) { lines.push(a === b ? 'Every recorded event is the same.' : 'Recorded events differ.'); if (a !== b) match = false; } }
    return { match, lines };
  }
  private digest(a: Row): string | null { const f = this.replayFile(a); if (!f) return null; const b = fs.readFileSync(f); return sha(b[0] === 0x1f ? gunzipSync(b) : b); }
  renameExperiment(o: { id: string; name: string }) { this.db.run('UPDATE experiments SET name=? WHERE id=?', plain(o.name), o.id); this.emit('results'); }
  async deleteExperiment(id: string) {
    const e = this.db.get('SELECT status FROM experiments WHERE id=?', id); if (!e) return; if (['running', 'draining', 'preparing'].includes(e.status) || this.sched.slots.some(s => s.exp.id === id)) throw new Error('Stop this experiment before deleting it');
    const n = this.db.get("SELECT COUNT(DISTINCT j.experiment_id) n FROM jobs j JOIN attempts a ON a.id=j.result_attempt WHERE a.experiment_id=? AND j.experiment_id<>?", id, id)!.n; if (n) throw new Error(`${n} other ${n === 1 ? 'experiment reuses' : 'experiments reuse'} results of this one. Delete those first.`);
    this.db.tx(() => { this.db.run('DELETE FROM reviews WHERE job_id IN (SELECT id FROM jobs WHERE experiment_id=?)', id); for (const t of ['attempts', 'jobs', 'approvals', 'calibrations']) this.db.run(`DELETE FROM ${t} WHERE experiment_id=?`, id); this.db.run('DELETE FROM experiments WHERE id=?', id); });
    await removeDir(this.root, path.join(this.root, 'runs', id)); this.emit('results');
  }

  async pair(o: { baseline: string | null; candidate: string | null }): Promise<PairDetail> {
    const one = async (id: string | null): Promise<PairSide | null> => {
      if (!id) return null; const r = this.db.get(`${Service.ROWS} WHERE j.id=?`, id); if (!r) throw new Error('Unknown game'); const g = this.row(r), a = this.attemptDir(id), f = a && this.replayFile(a), rv = this.db.get('SELECT * FROM reviews WHERE job_id=?', id); let metrics: ReplayMetrics | null = null, metricsError: string | null = f ? null : 'No replay stored for this game';
      if (f) { try { metrics = await this.host.metrics(f.endsWith('.bc26') ? 'bc26' : 'demo', f); } catch (e) { metricsError = `The replay could not be read: ${e instanceof Error ? e.message : e}`; } }
      return { row: g, metrics, metricsError, attemptId: a?.id ?? null, notes: rv?.notes ?? '', bookmarks: rv ? JSON.parse(rv.bookmarks) : [], pid: a?.pid ?? null, dir: a?.dir ?? null, startedAt: a?.started_at ?? null };
    };
    const [baseline, candidate] = [await one(o.baseline), await one(o.candidate)], any = (candidate ?? baseline)?.row; let buildDiff: PairDetail['buildDiff'] = null, note = 'Only one version here.';
    if (baseline && candidate) { const sn = [baseline, candidate].map(x => this.db.get('SELECT * FROM snapshots WHERE id=?', x.row.subject)!); if (sn.some(s => !s.has_source || !fs.existsSync(path.join(this.snaps.dir(s.id), 'src')))) note = 'At least one of the two builds has no stored source, so there is nothing to compare line by line.'; else { const norm = (s: Row) => (t: string) => t.replaceAll(s.package.replaceAll('.', '/'), 'bot').replaceAll(s.package, 'bot'); buildDiff = diffDirs(path.join(this.snaps.dir(sn[0].id), 'src'), path.join(this.snaps.dir(sn[1].id), 'src'), [norm(sn[0]), norm(sn[1])]); note = buildDiff.length ? 'Frozen sources of the two builds. The package name is written as "bot" on both sides.' : 'The two sources are the same apart from the package name.'; } }
    const missing = any ? [...new Set([baseline, candidate].flatMap(x => x ? [x.row.subject, x.row.opponent] : []))].filter(i => !fs.existsSync(this.snaps.classes(i))) : [];
    return { baseline, candidate, buildDiff, buildDiffNote: note, inRegression: !!any && !!this.db.get('SELECT 1 FROM regression WHERE key=?', this.regKey(any)), viewer: this.settings().viewerPath || this.project_?.info.viewerPath || null, rerunBlocked: missing.length ? 'The frozen files of a bot were cleaned up, so this exact game cannot be played again.' : null };
  }
  review(o: { jobId: string; notes: string; bookmarks: { round: number; text: string }[] }) { this.db.run('INSERT INTO reviews(job_id,notes,bookmarks) VALUES(?,?,?) ON CONFLICT(job_id) DO UPDATE SET notes=excluded.notes, bookmarks=excluded.bookmarks', o.jobId, o.notes, JSON.stringify(o.bookmarks)); }
  /** the same frozen inputs again, as an experiment of its own */
  repeatGames(o: { jobs: string[]; starts: number }) { return this.rerunPair(o, 'Repeat check of '); }
  /** Every game of an experiment that was played more than once with exactly the same bots, map and side, compared turn by turn. */
  async repeats(id: string): Promise<Repeat[]> {
    const out: Repeat[] = [], done = new Set<string>(); for (const j of this.db.all("SELECT DISTINCT spec_key FROM jobs WHERE experiment_id=? AND status='done' AND reused=0", id)) {
      const l = this.db.all("SELECT j.id, j.experiment_id, j.side, j.map_id, m.name map, s.name sname, o.name oname, a.winner, a.rounds, a.digest, a.started_at FROM jobs j JOIN attempts a ON a.id=j.result_attempt JOIN maps m ON m.id=j.map_id JOIN snapshots s ON s.id=j.subject JOIN snapshots o ON o.id=j.opponent WHERE j.spec_key=? AND j.status='done' AND j.reused=0 ORDER BY a.started_at", j.spec_key); if (l.length < 2 || done.has(j.spec_key)) continue; done.add(j.spec_key); const here = l.findIndex(x => x.experiment_id === id), a = l[0]; if (here < 0) continue;
      for (const b of l.slice(1, 6)) { const file = (i: string) => { const t = this.attemptDir(i); return t && this.replayFile(t); }, x = file(a.id), y = file(b.id), base = { map: a.map as string, mapId: a.map_id as string, side: a.side as 'A' | 'B', bot: a.sname as string, foe: a.oname as string, a: { job: a.id as string, winner: a.winner as string, rounds: a.rounds as number }, b: { job: b.id as string, winner: b.winner as string, rounds: b.rounds as number } }; if (a.digest && a.digest === b.digest) { out.push({ ...base, same: true, round: null, what: '' }); continue; } if (!x || !y || !x.endsWith('.bc26')) { const same = a.winner === b.winner && a.rounds === b.rounds; out.push({ ...base, same, round: null, what: same ? 'Judged by winner and length only, because a replay is missing.' : 'No replay to compare.' }); continue; } const v = await this.reps.same('bc26', x, y); out.push({ ...base, same: !v, round: v?.round ?? null, what: v?.what ?? '' }); }
    } return out;
  }
  rerunPair(o: { jobs: string[]; starts: number }, title = 'Rerun of ') {
    if (o.jobs.length !== o.starts) throw new Error('The number of games does not match what you approved'); const js = o.jobs.map(i => this.db.get('SELECT * FROM jobs WHERE id=?', i)!); if (js.some(j => !j)) throw new Error('Unknown game'); const e = this.db.get('SELECT * FROM experiments WHERE id=?', js[0].experiment_id)!, id = short(randomUUID().replaceAll('-', ''));
    for (const j of js) for (const s of [j.a, j.b]) if (!fs.existsSync(this.snaps.classes(s))) throw new Error('The frozen files of a bot were cleaned up, so this exact game cannot be played again.');
    this.db.tx(() => { this.db.insert('experiments', { id, name: `${title}${e.name}`.slice(0, 120), mode: 'rerun', purpose: e.purpose, status: 'running', input: JSON.stringify({ ...JSON.parse(e.input), mode: 'rerun', retention: 'all', reuse: false }), engine_id: e.engine_id, settings: e.settings, project_id: e.project_id, is_demo: e.is_demo, created_at: Date.now(), change_summary: '' }); this.db.insert('approvals', { experiment_id: id, starts: js.length, kind: 'start', at: Date.now() }); js.forEach((j, seq) => this.db.insert('jobs', { ...j, id: randomUUID(), experiment_id: id, seq, status: 'pending', priority: 0, stage: 0, result_attempt: null, reused: 0 })); });
    this.emit('results'); void this.sched.tick(); return id;
  }
  private regKey(g: GameRow) { return `${this.db.get('SELECT bot_id FROM snapshots WHERE id=?', g.opponent)?.bot_id ?? g.opponent}|${g.mapId}|${g.side}`; }
  regression(): RegressionRow[] { return this.db.all('SELECT * FROM regression WHERE project_id=? ORDER BY added_at DESC', this.project_?.id ?? '').map(r => ({ key: r.key, opponentBot: r.opponent_bot, opponent: r.opponent_name, mapId: r.map_id, map: r.map_name, side: r.side, addedAt: r.added_at })); }
  addRegression(jobId: string) { const g = this.row(this.db.get(`${Service.ROWS} WHERE j.id=?`, jobId)!), key = this.regKey(g); this.db.run('INSERT INTO regression(key,project_id,opponent_bot,opponent_name,map_id,map_name,side,from_job,added_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO NOTHING', key, this.need().id, key.split('|')[0], g.opponentName, g.mapId, g.mapName, g.side, jobId, Date.now()); return this.regression(); }
  removeRegression(key: string) { this.db.run('DELETE FROM regression WHERE key=?', key); return this.regression(); }

  // ---- export

  private build(id: string, o: ExportOptions): { preview: ExportPreview; data: Record<string, Uint8Array> } {
    const d = this.results(id), r = redactor([this.root, this.project_?.dir ?? this.root], o.keepPaths), names = new Map<string, string>(); for (const g of d.rows) { names.set(g.subject, g.subjectName); names.set(g.opponent, g.opponentName); } const anon = anonymize(d), name = (i: string) => o.anonymous ? anon(i) : r.f(names.get(i) ?? i), mask = [...d.snapshots].flatMap(b => [[b.name, b.id], [b.package, b.id]] as const).filter(x => x[0].length > 1).sort((x, y) => y[0].length - x[0].length), clean = (t: string) => { let v = r.f(t); if (o.anonymous) for (const [w, i] of mask) v = v.replaceAll(w, anon(i)); return v; }, enc = (s: string) => new TextEncoder().encode(s), data: Record<string, Uint8Array> = {}, warnings: string[] = [], base = `battlebench-${d.experiment.isDemo ? 'demo-' : ''}${(o.anonymous ? id : d.experiment.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || id}`;
    if (d.experiment.isDemo) warnings.push('This is demo data. The export says so.');
    if (o.format === 'csv' || o.format === 'tsv') data[`${base}.${o.format}`] = enc(gameTable(d, o.format === 'csv' ? ',' : '\t', name, clean)); else if (o.format === 'json') data[`${base}.json`] = enc(manifest(d, name, clean, o.anonymous)); else if (o.format === 'discord') data[`${base}.txt`] = enc(discord(d, o, name, clean));
    else {
      const files: Record<string, Uint8Array> = {}; let n = 0; for (const j of o.jobs) { const g = d.rows.find(x => x.jobId === j), a = g && this.attemptDir(j), f = a && this.replayFile(a); if (!g || !f) continue; const ext = season(d.experiment.isDemo ? 'demo' : 'bc26')!.replayExt; files[`${String(g.seq + 1).padStart(3, '0')}_${g.mapName}_${g.side}_${name(g.subject)}_v_${name(g.opponent)}_${g.outcome}`.replace(/[^\w.-]+/g, '-') + ext] = readReplay(path.dirname(f), ext); n++; }
      if (!n) throw new Error('None of the chosen games has a stored replay'); files['games.csv'] = enc(gameTable({ ...d, rows: d.rows.filter(x => o.jobs.includes(x.jobId)) }, ',', name, r.f)); warnings.push('Replay files contain the package names of both bots and everything the bots drew or wrote into them. They cannot be made anonymous.'); data[`${base}-replays.zip`] = zipSync(files, { level: 0 });
      return { data, preview: { files: [...Object.entries(data), ...Object.entries(files)].map(([k, b], i) => ({ name: i === 0 ? k : `  inside: ${k}`, bytes: b.length, text: k.endsWith('.csv') ? new TextDecoder().decode(b).slice(0, 20000) : null })), warnings, redacted: r.hits() } };
    }
    return { data, preview: { files: Object.entries(data).map(([k, b]) => ({ name: k, bytes: b.length, text: new TextDecoder().decode(b).slice(0, 60000) })), warnings, redacted: r.hits() } };
  }
  exportPreview(o: { id: string; options: ExportOptions }) { return this.build(o.id, o.options).preview; }
  async exportSave(o: { id: string; options: ExportOptions }) { const [[name, b]] = Object.entries(this.build(o.id, o.options).data), f = await this.desk.saveFile(name); if (!f) return null; writeAtomic(f, b); return path.basename(f); }
  copyText(t: string) { this.desk.copy(t); }

  // ---- replays

  private reps!: Replays;
  private locate(r: ReplayRef): Located {
    if (r.import) { const x = this.reps.imported().find(i => i.digest === r.import); if (!x) throw new Error('This replay is no longer in the list'); if (x.missing) throw new Error('The file of this imported replay is gone. Import it again.'); return { file: this.reps.file(r.import), season: 'bc26', engine: '', names: [x.a, x.b], hashes: ['', ''], mine: null, debug: [false, false], job: null }; }
    const j = this.db.get('SELECT * FROM jobs WHERE id=?', r.job!); if (!j) throw new Error('Unknown game'); const a = this.attemptDir(j.id), f = a && this.replayFile(a); if (!f) throw new Error(j.status === 'done' ? 'The replay of this game was not kept, or its file is gone.' : j.status === 'running' ? 'Replay available when the game finishes.' : 'This game has no replay.');
    const s = (i: string) => this.db.get('SELECT * FROM snapshots WHERE id=?', i)!, A = s(j.a), B = s(j.b), e = this.db.get('SELECT engine_id,is_demo,settings FROM experiments WHERE id=?', j.experiment_id)!, p = this.db.get('SELECT profile FROM engines WHERE id=?', e.engine_id ?? ''), label = new Map(this.bots().map(b => [b.package, b.displayName]));
    return { file: f, season: f.endsWith('.bc26') ? 'bc26' : 'demo', log: path.join(a.dir, 'stdout.log'), engine: p ? JSON.parse(p.profile).engineVersion : '', attempt: a, names: [label.get(A.package) ?? A.name, label.get(B.package) ?? B.name], hashes: [A.source_hash.slice(0, 7), B.source_hash.slice(0, 7)], mine: j.side, debug: [A.debug === 'debug', B.debug === 'debug'], job: j };
  }
  async openReplay(r: ReplayRef) { return this.reps.open(r, this.locate(r)); }
  async replayFlags(o: { ref: ReplayRef; limits: Limits }) { const at = this.locate(o.ref); return this.reps.flags(at, o.ref.import ?? at.attempt?.digest ?? undefined, o.limits); }
  async studyReplay(o: { ref: ReplayRef; limits: Limits }) { const at = this.locate(o.ref); return this.reps.study(at, o.ref.import ?? at.attempt?.digest ?? undefined, o.limits); }
  /** the games whose fingerprint starts with the code on the stamp in the replay viewer */
  findReplay(code: string): FoundReplay[] { const c = code.toLowerCase(); return [...this.db.all("SELECT j.id, j.experiment_id, j.side, a.digest, a.rounds, m.name map, x.package pa, y.package pb FROM attempts a JOIN jobs j ON j.result_attempt=a.id JOIN maps m ON m.id=j.map_id JOIN snapshots x ON x.id=j.a JOIN snapshots y ON y.id=j.b WHERE a.digest LIKE ? AND j.reused=0 ORDER BY a.started_at DESC LIMIT 20", c + '%').map(r => ({ ref: { job: r.id as string }, experiment: r.experiment_id as string, digest: r.digest as string, map: r.map as string, a: r.pa as string, b: r.pb as string, rounds: r.rounds as number })), ...this.reps.imported().filter(r => r.digest.startsWith(c)).map(r => ({ ref: { import: r.digest }, experiment: null, digest: r.digest, map: r.map, a: r.a, b: r.b, rounds: r.rounds }))]; }
  /** every game of one bot: its own results and those from result files, each match counted once */
  botGames(id: string): BotGame[] {
    const h = this.botHistory(id), b = this.bots().find(x => x.id === id)!, p = this.need().id, name = new Map(this.bots().map(x => [x.package, x.displayName])), pk = new Map(this.db.all('SELECT id,package,name FROM snapshots').map(s => [s.id as string, s])), nm = (x: string) => name.get(x) ?? x, out: BotGame[] = h.games.map(g => ({ foe: nm(pk.get(g.foe)?.package ?? g.foe), map: g.map, side: g.side, o: g.outcome, rounds: g.rounds || null, job: g.jobId, replay: g.replay, build: 'now' as const }));
    const seen = new Set(out.map(g => `${g.foe}|${g.map}|${g.side}`)); for (const r of this.db.all('SELECT * FROM outside WHERE project_id=? AND bot=?', p, b.package)) { const k = `${nm(r.opponent)}|${r.map}|${r.side}`; if (seen.has(k)) continue; seen.add(k); out.push({ foe: nm(r.opponent), map: r.map, side: r.side, o: r.outcome === 'w' ? 'win' : r.outcome === 'l' ? 'loss' : 'draw', rounds: r.rounds ?? null, job: null, replay: false, build: 'file' }); } return out;
  }
  async importReplays() { const f = await this.desk.pickFiles('Open replays', 'bc26'); return f.length ? this.reps.import(f, 'bc26') : []; }
  importedReplays() { return this.reps.imported(); }
  removeReplay(d: string) { this.reps.remove(d); return this.reps.imported(); }
  async relinkReplay(jobId: string) {
    const j = this.db.get('SELECT * FROM jobs WHERE id=?', jobId), a = j && this.db.get('SELECT * FROM attempts WHERE id=?', j.result_attempt ?? ''); if (!j || !a) throw new Error('This game has no result to which a replay could belong'); const f = (await this.desk.pickFiles('Find the replay of this game', 'bc26'))[0]; if (!f) return false; const b = fs.readFileSync(f), g = fileDigest(b);
    if (a.digest && a.digest !== g) throw new Error('This is not the file that was recorded with this result. Its fingerprint is different.');
    if (!a.digest) { const { doc: d } = await this.host.open('bc26', f, { engine: '' }), pk = (i: string) => this.db.get('SELECT package FROM snapshots WHERE id=?', i)!.package, m = this.db.get('SELECT name FROM maps WHERE id=?', j.map_id)!.name; if (d.teams[0].package !== pk(j.a) || d.teams[1].package !== pk(j.b) || d.map.name !== m || (d.winner ?? 'none') !== a.winner || d.total !== a.rounds) throw new Error(`This replay is about another game: ${d.teams[0].package} against ${d.teams[1].package} on ${d.map.name}, ${d.total} rounds.`); }
    fs.mkdirSync(a.dir, { recursive: true }); fs.writeFileSync(path.join(a.dir, 'match.bc26'), b); this.db.run('UPDATE attempts SET replay=1, digest=? WHERE id=?', g, a.id); this.emit('results'); return true;
  }
  async attachTrace(r: ReplayRef) { const f = (await this.desk.pickFiles('Choose a trace of exactly this game', 'jsonl'))[0]; if (!f) return false; const at = this.locate(r); this.reps.attach((await this.host.open(at.season, at.file, { engine: at.engine })).doc, f); return true; }
  saveMark(m: Parameters<Replays['saveMark']>[0]) { return this.reps.saveMark(m); }
  deleteMark(id: string) { return this.reps.deleteMark(id); }
  saveReplayNote(o: { digest: string; notes: string; tags: string[] }) { this.reps.saveNote(o); }
  async saveText(o: { name: string; text: string }) { const f = await this.desk.saveFile(o.name); if (!f) return null; if (this.project_ && inside(this.project_.dir, f)) throw new Error('Choose a place outside your Battlecode project. The app never writes into the project.'); writeAtomic(f, Buffer.from(o.text)); return path.basename(f); }
  clearDerived() { this.reps.clearDerived(); return this.storage(); }

  // ---- version tree

  private treeId() { return this.need().det.season ?? 'none'; }
  private demo() { return this.need().info.isDemo; }
  tree(): Tree { return this.project_?.det.supported ? { ...this.vers.tree(this.treeId()), places: this.places() } : { lanes: [], versions: [] }; }
  private places(): Record<string, Place> { return JSON.parse(this.db.meta(`places:${this.need().id}`) ?? '{}'); }
  placeBot(o: { id: string; place: Place | null }) {
    const l = this.places(), has = (i: string) => this.bots().some(b => b.id === i); if (!has(o.id)) throw new Error('This bot is no longer in the project');
    if (!o.place) delete l[o.id]; else {
      if (o.place.laneId && !this.vers.tree(this.treeId()).lanes.some(x => x.id === o.place!.laneId)) throw new Error('This lane no longer exists'); if (o.place.parent && !has(o.place.parent)) throw new Error('The bot it was built on is no longer in the project');
      for (let p = o.place.parent, n = 0; p && n < 1000; p = l[p]?.parent ?? null, n++) if (p === o.id) throw new Error('A bot cannot be built on itself or on one of its own successors');
      l[o.id] = o.place;
    }
    this.db.setMeta(`places:${this.need().id}`, JSON.stringify(l)); return this.changed();
  }
  arrange(o: { to: string | null; ids: string[] }) {
    const l = this.places(), t = this.vers.tree(this.treeId()), known = new Map(this.bots().map(b => [b.id, b])), saved = new Map(t.versions.flatMap(v => v.builds.map(b => [b.botId, v] as const))); if (o.to && o.to !== 'tray' && !t.lanes.some(x => x.id === o.to)) throw new Error('This lane no longer exists');
    o.ids.forEach((id, order) => {
      if (!known.has(id)) throw new Error('This bot is no longer in the project'); const v = saved.get(id), old = l[id];
      if (o.to === 'tray') { if (v) this.vers.update(v.id, { laneId: null }); delete l[id]; return; }
      if (v) this.vers.update(v.id, { laneId: o.to }); l[id] = { laneId: o.to, parent: old?.parent ?? null, original: o.to === null, order };
    });
    this.db.setMeta(`places:${this.need().id}`, JSON.stringify(l)); return this.changed();
  }
  private lib!: Library;
  botInfo(o: { id: string; notes?: string; hidden?: boolean; owner?: 'mine' | 'reference' | null; family?: string | null }) { const { id, ...x } = o; if (!this.bots().some(b => b.id === id)) throw new Error('This bot is no longer in the project'); this.lib.save(this.need().id, id, x); this.emit('project'); }
  botHistory(id: string) { const b = this.bots().find(x => x.id === id); if (!b) throw new Error('This bot is no longer in the project'); return this.lib.history(this.need().id, b, this.demo()); }
  async importResults() { const p = this.need(), f = await this.desk.pickFiles('Choose a table with results', 'csv'); let n = 0; for (const x of f) n += this.lib.readOutside(p.id, path.basename(x), fs.readFileSync(x, 'utf8')); if (n) this.emit('project'); return n; }
  /** Takes over battlebench.json once for each content. Labels and places the user set in the app stay. */
  private readNotes(dir: string) {
    const f = path.join(dir, 'battlebench.json'), key = `notes:${this.need().id}`; let raw: string; try { if (fs.statSync(f).size > 500000) return; raw = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); } catch { return; }
    const h = sha(raw); let n; try { n = notesSchema.parse(JSON.parse(raw)); } catch { this.project_!.info.problems.push({ code: 'notes', text: 'battlebench.json in the project folder could not be read, so its labels and lanes were left out.', fix: 'Check it for a missing comma or bracket, then read the project again.' }); return; }
    // tables with results from elsewhere; they are read again whenever they change
    for (const r of n.results) { const g = path.resolve(dir, r); if (!inside(dir, g) || !/\.csv$/i.test(g)) continue; try { this.lib.readOutside(this.need().id, r, fs.readFileSync(g, 'utf8')); } catch (e) { this.project_!.info.problems.push({ code: 'notes', text: `The results in ${r} could not be read. ${e instanceof Error ? e.message : e}`, fix: 'Correct the file, then read the project again.' }); } }
    if (this.db.meta(key) === h) return;
    const t = this.treeId(), tree = this.vers.tree(t), same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase(), places = this.places();
    if (n.lanes.length && !tree.versions.length && !Object.keys(places).length && this.vers.untouched(t)) for (const l of tree.lanes) this.vers.deleteLane(t, l.id);
    for (const l of n.lanes) if (!this.vers.tree(t).lanes.some(x => same(x.name, l.name))) this.vers.saveLane(t, { id: null, name: l.name, color: l.color });
    const lanes = this.vers.tree(t).lanes, find = (p: string) => this.bots_.find(b => b.package === p && b.kind === 'source') ?? this.bots_.find(b => b.package === p), given = new Map(this.db.all('SELECT bot_id,label FROM bot_labels WHERE project_id=?', this.need().id).map(r => [r.bot_id as string, r.label as string | null]));
    for (const x of n.bots) { const b = find(x.package); if (!b) continue; if (x.label && !given.get(b.id)) this.db.run('INSERT INTO bot_labels(project_id,bot_id,label,debug) VALUES(?,?,?,NULL) ON CONFLICT(project_id,bot_id) DO UPDATE SET label=excluded.label', this.need().id, b.id, plain(x.label)); const lane = x.lane && lanes.find(l => same(l.name, x.lane!)); const i = this.lib.info(this.need().id).get(b.id); if (!i && (x.hidden !== undefined || x.owner || x.notes)) this.lib.save(this.need().id, b.id, { hidden: !!x.hidden, owner: x.owner ?? null, notes: x.notes ?? '' }); if (!places[b.id] && (lane || x.original || x.builtOn)) places[b.id] = { laneId: lane ? lane.id : null, parent: x.builtOn ? find(x.builtOn)?.id ?? null : null, original: !!x.original }; }
    this.db.tx(() => { this.db.setMeta(`places:${this.need().id}`, JSON.stringify(places)); this.db.setMeta(key, h); });
  }

  private changed(): Tree { this.emit('project'); return this.tree(); }
  saveLane(o: { id: string | null; name: string; color: string }) { this.vers.saveLane(this.treeId(), o); return this.changed(); }
  moveLane(o: { id: string; by: number }) { this.vers.moveLane(this.treeId(), o.id, o.by); return this.changed(); }
  deleteLane(id: string) { this.vers.deleteLane(this.treeId(), id); return this.changed(); }
  updateVersion(o: { id: string; meta: Partial<VersionMeta>; collapsed?: boolean }) { this.vers.update(o.id, o.meta, o.collapsed); return this.changed(); }
  setBest(id: string | null) { this.vers.setBest(this.treeId(), id); return this.changed(); }
  async deleteVersion(id: string) { const b = this.vers.tree(this.treeId()).versions.find(v => v.id === id)?.builds.map(x => x.botId) ?? []; for (const e of this.db.all("SELECT input,name FROM experiments WHERE status='preparing'")) if (b.some(x => e.input.includes(x))) throw new Error(`${e.name} is just being prepared with this version`); await this.vers.remove(id); return this.changed(); }
  private async source(b: BuildSource): Promise<Source> {
    if (b.from === 'import') { const x = this.vers.imported(b.token, b.index); return { bot: x.bot, kind: b.kind, origin: x.from, git: null }; }
    const p = this.need(), bot = this.bots().find(x => x.id === b.botId); if (!bot) throw new Error('This bot is no longer in the project'); if (bot.kind === 'imported') throw new Error('This bot was imported as a compiled snapshot. Import its folder into the tree instead.'); if (bot.kind === 'saved') this.vers.verified(bot.id);
    const git = bot.kind === 'source' ? await gitState(p.dir, p.info.git) : null; return { bot, kind: b.kind, origin: bot.root, git: git && JSON.stringify(git) };
  }
  /** Compiles a saved build from its stored files. A bot that does not compile is still saved, and says so. */
  private async compileSaved(versionId: string) {
    const p = this.need(); if (!p.info.profile) return; const engine = await this.snaps.engine(p.info.profile);
    for (const b of this.vers.tree(this.treeId()).versions.find(v => v.id === versionId)?.builds ?? []) { if (b.compiled || b.problem) continue; const e = this.vers.bots(this.treeId()).find(x => x.id === b.botId)!; if (e.language === 'python' || e.language === 'scala') continue; try { this.vers.linked(b.id, await this.snaps.bot(e, engine, null, { release: p.det.javaMajor, demo: p.info.isDemo, keepName: true }), null); } catch (x) { if (!(x instanceof CompileError)) throw x; this.vers.linked(b.id, null, `It does not compile. ${x.log.split('\n')[0]}`); } }
  }
  async saveVersion(o: { meta: VersionMeta; builds: BuildSource[] }) { const s: Source[] = []; for (const b of o.builds) s.push(await this.source(b)); const id = await this.vers.save(this.treeId(), o.meta, s, this.demo()); await this.compileSaved(id); this.changed(); return id; }
  /** several bots at once: x and x_debug become one version, and every parent stays unknown until the user sets it */
  async saveMany(ids: string[]) {
    const all = this.bots(), pick = [...new Set(ids)].map(i => all.find(b => b.id === i)).filter((b): b is BotEntry => !!b && (b.kind === 'source' || b.kind === 'classes')), twin = (b: BotEntry) => /_debug$/i.test(b.package) ? pick.find(x => x.package === b.package.replace(/_debug$/i, '')) : undefined; let n = 0;
    for (const b of pick) { if (twin(b)) continue; const d = pick.find(x => twin(x) === b), builds: BuildSource[] = [{ from: 'project', botId: b.id, kind: !d && (b.debug === 'debug' || /_debug$/i.test(b.package)) ? 'debug' : 'clean' }, ...(d ? [{ from: 'project' as const, botId: d.id, kind: 'debug' as const }] : [])]; await this.saveVersion({ meta: { name: b.displayName, laneId: null, parent: { state: 'unknown' }, author: '', date: b.modified ? localDate(b.modified) : today(), notes: '' }, builds }); n++; }
    return n;
  }
  async addBuild(o: { versionId: string; build: BuildSource }) { await this.vers.addBuild(o.versionId, await this.source(o.build), this.demo()); await this.compileSaved(o.versionId); this.changed(); }
  async importVersion(o: { zip: boolean }): Promise<ImportSet | null> { this.need(); if (o.zip) { const f = (await this.desk.pickFiles('Choose a ZIP with a bot', 'zip'))[0]; return f ? this.vers.scan(this.vers.unzip(f), path.basename(f), this.demo()) : null; } const d = await this.desk.pickFolder('Choose the folder of a bot'); return d ? this.vers.scan(d, path.basename(d), this.demo()) : null; }
  async forkCopy(o: { from: string; name: string; laneId: string | null; author: string; notes: string }) { const v = this.tree().versions.find(x => x.id === o.from); if (!v) throw new Error('This version no longer exists'); if (v.draft) throw new Error('Save this working copy before forking it'); const d = await this.desk.pickFolder('Choose where the new working folder should be created'); if (!d) return null; const folder = await this.vers.copyTo(v.builds.map(b => b.id), d, o.name, this.need().dir, this.demo()), id = this.vers.addDraft(this.treeId(), o, folder); this.changed(); this.desk.reveal(folder); return { id, folder }; }
  readDraft(id: string) { const v = this.vers.draft(id); return this.vers.scan(v.work_dir, 'working copy', this.demo()); }
  async saveDraft(o: { id: string; builds: BuildSource[]; date: string; notes: string }) { const s: Source[] = []; for (const b of o.builds) s.push(await this.source(b)); await this.vers.saveDraft(o.id, s, o.date, o.notes, this.demo()); await this.compileSaved(o.id); this.changed(); }
  async openDraft(id: string) { const e = await this.desk.openPath(this.vers.draft(id).work_dir); if (e) throw new Error(e); }
  versionFiles(id: string) { return this.vers.files(id); }
  versionFile(o: { buildId: string; path: string }) { return this.vers.file(o.buildId, o.path); }
  versionDiff(o: { buildId: string; against: string | null }) { return this.vers.diff(o.buildId, o.against); }
  versionResults(id: string) { return this.vers.results(id); }
  async restoreVersion(o: { id: string; builds: string[] }) { const v = this.tree().versions.find(x => x.id === o.id); if (!v) throw new Error('This version no longer exists'); if (o.builds.some(b => !v.builds.some(x => x.id === b))) throw new Error('This build belongs to another version'); const d = await this.desk.pickFolder('Choose where the new folder with the copy should be created'); if (!d) return null; const f = await this.vers.copyTo(o.builds, d, v.name, this.need().dir, this.demo()); this.desk.reveal(f); return f; }
  private exportOf(o: { id: string; builds: string[]; notes: boolean }) { return this.vers.export(o.id, o.builds, o.notes, redactor([this.root, this.need().dir], false).f); }
  versionExportPreview(o: { id: string; builds: string[]; notes: boolean }) { return this.exportOf(o).preview; }
  async versionExportSave(o: { id: string; builds: string[]; notes: boolean }) { const e = this.exportOf(o), f = await this.desk.saveFile(e.preview.file); if (!f) return null; if (inside(this.need().dir, f)) throw new Error('Choose a place outside your Battlecode project. The app never writes into the project.'); this.vers.write(f, e.data); return path.basename(f); }

  // ---- settings, storage

  settings(): Settings { const s = this.db.meta('settings'); return { ...defaults(), ...(s ? JSON.parse(s) : {}) }; }
  saveSettings(s: Partial<Settings>) { const n = { ...this.settings(), ...s }; this.db.setMeta('settings', JSON.stringify(n)); this.emit('state'); return n; }
  async pickJava() { const d = await this.desk.pickFolder('Choose the folder of a Java JDK (it contains bin)'); if (!d) return null; const j = await checkJdk(d); if (!j) throw new Error('There is no working java in this folder'); if (!j.javac) throw new Error('This is a Java runtime without a compiler. Choose a JDK.'); const s = this.saveSettings({ javaHome: d }); if (this.project_ && !this.project_.info.isDemo) { this.db.run('UPDATE projects SET profile=NULL WHERE id=?', this.project_.id); await this.load(this.project_.dir); } return s; }
  async pickViewer() { const f = await this.desk.pickFile('Choose the Battlecode viewer program'); if (!f) return null; const s = this.saveSettings({ viewerPath: f }); if (this.project_) this.project_.info.viewerPath = f; this.emit('project'); return s; }
  storage(): StorageUse {
    const runs = path.join(this.root, 'runs'), items: StorageUse['items'] = []; let r = 0, s = 0;
    for (const e of this.db.all('SELECT id,name,created_at,status FROM experiments ORDER BY created_at DESC')) { const b = dirSize(path.join(runs, e.id)); r += b; items.push({ id: e.id, kind: 'experiment', name: e.name, bytes: b, createdAt: e.created_at, inUse: ['running', 'draining', 'preparing'].includes(e.status) ? 'running now' : null }); }
    for (const x of this.db.all('SELECT * FROM snapshots WHERE removed_at IS NULL')) { const b = dirSize(this.snaps.dir(x.id)), n = this.db.get('SELECT COUNT(DISTINCT experiment_id) n FROM jobs WHERE subject=? OR opponent=?', x.id, x.id)!.n; s += b; items.push({ id: x.id, kind: 'snapshot', name: `${x.name} (${x.id.slice(0, 8)})`, bytes: b, createdAt: x.created_at, inUse: n ? `needed to repeat ${n} ${n === 1 ? 'experiment' : 'experiments'}` : this.vers.usedBy(x.id) ? `compiled form of the saved version ${this.vers.usedBy(x.id)}, can be made again` : null }); }
    const database = walk(this.root, { depth: 0 }).reduce((a, f) => a + f.size, 0), other = ['engines', 'maps', 'gradle', 'versions'].reduce((a, d) => a + dirSize(path.join(this.root, d)), 0);
    const opened = dirSize(path.join(this.root, 'replays')), derived = dirSize(path.join(this.root, 'derived')); return { runs: r, snapshots: s + other, database, opened, derived, total: r + s + other + database + opened + derived, path: this.root, items };
  }
  async cleanup(ids: string[]) {
    for (const i of ids) { if (this.db.get('SELECT 1 FROM experiments WHERE id=?', i)) await this.deleteExperiment(i); else if (this.db.get('SELECT 1 FROM snapshots WHERE id=?', i)) { if (this.db.get("SELECT 1 FROM jobs WHERE (a=? OR b=?) AND status IN ('pending','running')", i, i)) throw new Error('This bot is still needed by an unfinished experiment'); await removeDir(this.root, this.snaps.dir(i)); this.db.run('UPDATE snapshots SET removed_at=?, imported=0 WHERE id=?', Date.now(), i); } }
    this.emit('project'); return this.storage();
  }
  calibrations() { return this.db.all('SELECT * FROM calibrations ORDER BY at DESC LIMIT 40').map(r => ({ workers: r.workers, games: r.games, gamesPerMinute: r.per_minute, failures: r.failures, peakMemoryMb: r.peak_mb, uiLagMs: r.ui_lag_ms, createdAt: r.at })); }
  async free() { return freeBytes(this.root); }
}
/** Asks an installed git whether tracked files changed. Hooks and file monitors from the repo's own settings are switched off, and git may not write its index. */
async function gitState(dir: string, git: ProjectInfo['git']): Promise<ProjectInfo['git']> { if (!git) return null; const r = await run('git', ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${os.devNull}`, '-C', dir, 'status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all'], { timeout: 15000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }); return { ...git, dirty: r.code === 0 ? r.out.trim() !== '' : null }; }
const localDate = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function tryRead(f: string) { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }
