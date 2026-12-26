import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Db } from './db';
import { copyFiles, dirSize, hashFiles, sha, short, walk, writeAtomic } from './files';
import { cleanJavaEnv, javacBin, relTo, run } from './java';
import { season } from './adapters';
import type { FoundMap } from './discovery';
import type { BotEntry, EngineProfile } from '../shared/types';

/** Frozen inputs: bots, maps and engine, stored by content under the app data folder. */
export class CompileError extends Error { constructor(m: string, readonly log: string) { super(m); } }
export class Snapshots {
  constructor(private db: Db, readonly root: string) {}
  dir(id: string) { return path.join(this.root, 'snapshots', id); }
  classes(id: string) { return path.join(this.dir(id), 'classes'); }
  mapDir(id: string) { return path.join(this.root, 'maps', id); }

  /** copies the engine and its libraries, so that an update of the project cannot change an old experiment */
  async engine(p: EngineProfile): Promise<EngineProfile> {
    const old = this.db.get('SELECT profile FROM engines WHERE id=?', p.engineHash); if (old) { const f = JSON.parse(old.profile) as EngineProfile; if (f.classpath.every(x => fs.existsSync(x))) return { ...f, javaHome: p.javaHome }; }
    const d = path.join(this.root, 'engines', p.engineHash); await fsp.mkdir(d, { recursive: true });
    const cp: string[] = []; for (const f of p.classpath) { const t = path.join(d, path.basename(f)); if (!fs.existsSync(t)) { await fsp.copyFile(f, t + '.tmp'); await fsp.rename(t + '.tmp', t); } cp.push(t); }
    const frozen = { ...p, classpath: cp };
    this.db.run('INSERT INTO engines(id,profile,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET profile=excluded.profile', p.engineHash, JSON.stringify(frozen), Date.now());
    return frozen;
  }

  async map(m: FoundMap, seasonId: string): Promise<string> {
    const e = m.entry, d = this.mapDir(e.id), f = path.join(d, e.name + season(seasonId)!.mapExt), b = m.read();
    if (short(sha(b)) !== e.id) throw new Error(`The map ${e.name} changed while the experiment was being prepared`);
    if (!fs.existsSync(f)) writeAtomic(f, b);
    this.db.run('INSERT INTO maps(id,name,data,imported,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING', e.id, e.name, JSON.stringify(e), e.sourceKind === 'imported' ? 1 : 0, Date.now());
    return e.id;
  }

  /** Freezes a bot: copy first, then compile the copy. Two bots with the same package and class files are one snapshot. */
  async bot(b: BotEntry, profile: EngineProfile, git: { commit: string; dirty: boolean | null } | null, opts: { release: number; imported?: boolean; demo?: boolean; keepName?: boolean }): Promise<string> {
    if (b.snapshotId) { if (!fs.existsSync(this.classes(b.snapshotId))) throw new Error(`The stored files of ${b.displayName} were cleaned up`); return b.snapshotId; }
    if (b.problems.length && b.language !== 'java' && b.language !== 'classes') throw new Error(`${b.displayName}: ${b.problems[0]}`);
    const work = path.join(this.root, 'tmp', `snap-${process.pid}-${Math.random().toString(36).slice(2, 10)}`), src = path.join(work, 'src'), cls = path.join(work, 'classes');
    await fsp.mkdir(cls, { recursive: true });
    try {
      const inPkg = (rel: string) => rel.startsWith(b.package.replaceAll('.', '/') + '/');
      const isSource = !opts.demo && b.kind === 'source' || !opts.demo && b.kind === 'saved' && b.language !== 'classes';
      if (isSource) {
        const all = walk(b.absRoot, { keep: r => /\.java$/.test(r) || inPkg(r) }), stage = path.join(work, 'stage'); await copyFiles(all, stage);
        const now = hashFiles(walk(stage, { keep: inPkg })); if (now !== b.contentHash) b = { ...b, contentHash: now };
        const files = walk(stage, { keep: r => inPkg(r) && r.endsWith('.java') }), arg = path.join(work, 'javac.args'), q = (s: string) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
        fs.writeFileSync(arg, ['-encoding', 'UTF-8', '-g', '-nowarn', '-proc:none', '-implicit:class', '-source', String(opts.release), '-target', String(opts.release), '-cp', q(profile.classpath.map(c => relTo(work, c)).join(path.delimiter)), '-sourcepath', q(relTo(work, stage)), '-d', q(relTo(work, cls)), ...files.map(f => q(relTo(work, f.abs)))].join('\n'));
        const r = await run(javacBin(profile.javaHome), ['@' + arg], { cwd: work, timeout: 180000, env: cleanJavaEnv() });
        if (r.code !== 0) throw new CompileError(`${b.displayName} does not compile`, (r.err + r.out).replaceAll('stage' + path.sep, '').slice(0, 8000));
        // keep the sources that went into it: the bot itself and whatever it pulled in from other packages
        const used = new Set(walk(cls).map(f => f.rel.replace(/\$.*(?=\.class$)/, '').replace(/\.class$/, '.java')));
        await copyFiles(walk(stage, { keep: r => inPkg(r) || used.has(r) }), src);
      } else {
        // compiled bots: its own package plus shared helper folders, but not the other bots in the same place
        const all = walk(b.absRoot, { limit: 20000 }), other = new Set(all.filter(f => /(^|\/)(RobotPlayer\.class|bot\.json)$/.test(f.rel) && !inPkg(f.rel) && f.rel.includes('/')).map(f => f.rel.slice(0, f.rel.lastIndexOf('/') + 1)));
        const mine = opts.demo ? all : all.filter(f => inPkg(f.rel) || f.rel.endsWith('.class') && ![...other].some(o => f.rel.startsWith(o)));
        if (mine.reduce((a, f) => a + f.size, 0) > 80e6) throw new Error(`${b.displayName}: the class folder is larger than 80 MB`);
        await copyFiles(mine, cls);
      }
      const files = walk(cls); if (!files.length) throw new CompileError(`${b.displayName} produced no class files`, '');
      const artifact = hashFiles(files), id = short(sha(b.package, artifact)), to = this.dir(id), hasSource = isSource ? 1 : 0;
      writeAtomic(path.join(work, 'snapshot.json'), JSON.stringify({ package: b.package, artifact, source: b.contentHash, git, engine: profile.engineHash, java: profile.javaVersion }, null, 1));
      if (!fs.existsSync(this.classes(id))) { await fsp.mkdir(path.dirname(to), { recursive: true }); await fsp.rm(path.join(work, 'stage'), { recursive: true, force: true }); await fsp.rm(path.join(work, 'javac.args'), { force: true }); await fsp.rename(work, to); }
      this.db.run(`INSERT INTO snapshots(id,package,name,kind,artifact_hash,source_hash,debug,origin,bot_id,git,bytes,created_at,has_source,imported,is_demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=${opts.keepName ? 'name' : 'excluded.name'}, removed_at=NULL, debug=excluded.debug, imported=max(imported, excluded.imported)`,
        id, b.package, b.label || b.displayName, b.kind, artifact, b.contentHash, b.debug, b.root, b.id, git ? JSON.stringify(git) : null, dirSize(to), Date.now(), hasSource, opts.imported ? 1 : 0, opts.demo ? 1 : 0);
      return id;
    } finally { await fsp.rm(work, { recursive: true, force: true }).catch(() => {}); }
  }
}
