import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import type { Db, Row } from './db';
import { copyFiles, hashFiles, inside, removeDir, sha, short, walk, writeAtomic, type Walked } from './files';
import { classPackage, debugOf } from './discovery';
import { diffDirs } from './diff';
import type { BotEntry, BuildKind, FoundBuild, ImportSet, ParentChoice, SavedBuild, Tree, Version, VersionDiff, VersionExport, VersionFile, VersionMeta, VersionResults } from '../shared/types';

/**
 * The version tree. Files of a saved build live under versions/<hash> in the app data folder, are read only and are checked against their hash
 * before every use. Nothing here writes into a project: working copies and restored copies always go into a new folder outside of it.
 */
const LANES: [string, string][] = [['Eco', 'green'], ['Hybrid', 'gold'], ['Aggro', 'red']];
const MAX_FILES = 4000, MAX_BYTES = 200e6, TEXT = /\.(java|scala|py|txt|md|json|gradle|properties|csv|xml|ya?ml)$/i, NOTE = 'battlebench-version.json';
const newId = () => short(randomUUID().replaceAll('-', '')), clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim();
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** a name that is safe as a folder on every system */
export const folderName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').slice(0, 60).replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1-bot').trim() || 'version';
export interface Source { bot: BotEntry; kind: BuildKind; origin: string; git: string | null }

export class Versions {
  private imports = new Map<string, { bots: BotEntry[]; from: string }>();
  constructor(private db: Db, readonly root: string) {}
  private store(hash: string) { return path.join(this.root, 'versions', short(hash)); }

  // ---- reading

  tree(t: string): Tree {
    if (!this.db.get('SELECT 1 FROM lanes WHERE tree=?', t) && !this.db.meta(`lanes:${t}`)) this.db.tx(() => { LANES.forEach(([name, color], pos) => this.db.insert('lanes', { id: newId(), tree: t, name, color, pos })); this.db.setMeta(`lanes:${t}`, '1'); });
    const best = this.db.meta(`best:${t}`), b = this.db.all('SELECT b.* FROM builds b JOIN versions v ON v.id=b.version_id WHERE v.tree=? ORDER BY b.kind', t);
    return { lanes: this.db.all('SELECT id,name,color,pos FROM lanes WHERE tree=? ORDER BY pos', t) as Tree['lanes'], versions: this.db.all('SELECT * FROM versions WHERE tree=? ORDER BY date, created_at, rowid', t).map((v): Version => ({
      id: v.id, name: v.name, laneId: v.lane_id, parentId: v.parent_id, parentState: v.parent_state, draft: v.state === 'draft' ? { folder: v.work_dir, exists: fs.existsSync(v.work_dir) } : null, author: v.author, date: v.date, notes: v.notes, collapsed: !!v.collapsed, best: v.id === best, builds: b.filter(x => x.version_id === v.id).map(this.build), createdAt: v.created_at })) };
  }
  private build = (r: Row): SavedBuild => ({ id: r.id, botId: `ver-${r.id}`, kind: r.kind, package: r.package, hash: r.hash, files: r.files, bytes: r.bytes, origin: r.origin, commit: r.git ? JSON.parse(r.git).commit : null, savedAt: r.saved_at, problem: r.problem, compiled: !!r.snapshot_id });
  /** saved builds as bots, so that every other part of the app can use them like any other bot */
  bots(t: string): BotEntry[] {
    const rows = this.db.all('SELECT b.*, v.name vname FROM builds b JOIN versions v ON v.id=b.version_id WHERE v.tree=? ORDER BY v.name, b.kind', t);
    return rows.map(r => ({ id: `ver-${r.id}`, package: r.package, displayName: r.kind === 'debug' ? `${r.vname} (debug)` : r.vname, label: null, kind: 'saved', root: `saved version ${r.hash.slice(0, 7)}`, absRoot: this.store(r.hash), language: r.language, debug: r.kind === 'debug' ? 'debug' : 'competition', debugReason: `saved as the ${r.kind} build`, contentHash: r.content_hash, files: r.files, modified: r.saved_at, snapshotId: null, problems: fs.existsSync(this.store(r.hash)) ? r.problem ? [String(r.problem).split('\n')[0]] : [] : ['The stored files of this version are missing.'] }));
  }
  private version(id: string): Row { const v = this.db.get('SELECT * FROM versions WHERE id=?', id); if (!v) throw new Error('This version no longer exists'); return v; }
  private buildRow(id: string): Row { const b = this.db.get('SELECT * FROM builds WHERE id=?', id); if (!b) throw new Error('This build no longer exists'); return b; }
  /** the stored folder, but only if it still is exactly what was saved */
  verified(buildId: string): string { const b = this.buildRow(buildId.replace(/^ver-/, '')), d = this.store(b.hash); if (!fs.existsSync(d)) throw new Error('The stored files of this version are missing.'); if (hashFiles(walk(d)) !== b.hash) throw new Error('The stored files of this version were changed or damaged on disk. They no longer match their hash, so they are not used.'); return d; }

  // ---- storing files

  /** The bot's own folder plus the other source files of the project that it refers to. */
  private collect(b: BotEntry, demo: boolean): Walked[] {
    const pkg = b.package.replaceAll('.', '/') + '/', all = walk(b.absRoot, { limit: 60000 }); if (demo) return all.filter(f => !f.rel.startsWith('.'));
    const by = new Map(all.map(f => [f.rel, f])), take = new Map(all.filter(f => f.rel.startsWith(pkg)).map(f => [f.rel, f])), java = b.kind === 'source' || b.kind === 'saved' && b.language !== 'classes';
    if (java) { const todo = [...take.values()]; while (todo.length) { const f = todo.pop()!; if (!/\.(java|scala)$/.test(f.rel)) continue; for (const m of fs.readFileSync(f.abs, 'utf8').matchAll(/\b[A-Za-z_]\w*(?:\s*\.\s*(?:[A-Za-z_]\w*|\*(?=\s*;)))+/g)) { const p = m[0].replace(/\s/g, '').split('.'), hit = p.at(-1) === '*' ? all.filter(x => x.rel.startsWith(p.slice(0, -1).join('/') + '/') && !x.rel.slice(p.slice(0, -1).join('/').length + 1).includes('/') && /\.(java|scala)$/.test(x.rel)) : p.map((_, i) => by.get(p.slice(0, i + 1).join('/') + '.java')).filter((x): x is Walked => !!x); for (const h of hit) if (!take.has(h.rel)) { take.set(h.rel, h); todo.push(h); } } } }
    else { const others = new Set(all.filter(f => f.rel.endsWith('/RobotPlayer.class') && !f.rel.startsWith(pkg)).map(f => f.rel.slice(0, f.rel.lastIndexOf('/') + 1))); for (const f of all) if (f.rel.endsWith('.class') && ![...others].some(o => f.rel.startsWith(o))) take.set(f.rel, f); }       // compiled bots may need helper classes next to them
    return [...take.values()].sort((x, y) => x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0);
  }
  private async keep(s: Source, demo: boolean): Promise<Row> {
    const files = this.collect(s.bot, demo); if (!files.length) throw new Error(`${s.bot.displayName} has no files`); if (files.length > MAX_FILES || files.reduce((a, f) => a + f.size, 0) > MAX_BYTES) throw new Error(`${s.bot.displayName} is too large to save (more than ${MAX_FILES} files or 200 MB)`);
    const tmp = path.join(this.root, 'tmp', `ver-${newId()}`); await copyFiles(files, tmp);
    // hashed from the copy: whatever happens in the working folder meanwhile, the hash describes what was stored
    const kept = walk(tmp), hash = hashFiles(kept), pkg = s.bot.package.replaceAll('.', '/') + '/', content = hashFiles(demo ? kept : kept.filter(f => f.rel.startsWith(pkg))), to = this.store(hash);
    if (!fs.existsSync(to)) { for (const f of kept) fs.chmodSync(f.abs, 0o444); await fsp.mkdir(path.dirname(to), { recursive: true }); await fsp.rename(tmp, to); } else { await removeDir(this.root, tmp); if (hashFiles(walk(to)) !== hash) throw new Error('A stored copy with the same content is damaged on disk. Delete the version that uses it first.'); }
    return { id: newId(), kind: s.kind, package: s.bot.package, language: s.bot.language, hash, content_hash: content, files: kept.length, bytes: kept.reduce((a, f) => a + f.size, 0), origin: s.origin, git: s.git, snapshot_id: null, problem: s.bot.problems.join(' ') || null, saved_at: Date.now() };
  }
  private async drop(hash: string) { if (this.db.get('SELECT 1 FROM builds WHERE hash=?', hash)) return; const d = this.store(hash); for (const f of walk(d)) { try { fs.chmodSync(f.abs, 0o644); } catch { /* deleted next */ } } await removeDir(this.root, d); }

  // ---- changing the tree

  private place(t: string, id: string | null, m: Partial<VersionMeta>): Row {
    const r: Row = {}; if (m.name !== undefined) { r.name = clean(m.name).replace(/\s+/g, ' '); if (!r.name) throw new Error('Give the version a name'); } if (m.author !== undefined) r.author = clean(m.author); if (m.notes !== undefined) r.notes = clean(m.notes);
    if (m.date !== undefined) { const d = new Date(m.date + 'T00:00:00Z'); if (isNaN(+d) || d.toISOString().slice(0, 10) !== m.date) throw new Error('This date does not exist'); r.date = m.date; }
    if (m.laneId !== undefined) { if (m.laneId && !this.db.get('SELECT 1 FROM lanes WHERE id=? AND tree=?', m.laneId, t)) throw new Error('This lane no longer exists'); r.lane_id = m.laneId; }
    if (m.parent !== undefined) { r.parent_state = m.parent.state; r.parent_id = m.parent.state === 'known' ? m.parent.id : null; this.checkParent(t, id, m.parent); }
    return r;
  }
  private checkParent(t: string, id: string | null, p: ParentChoice) {
    if (p.state === 'original') { const o = this.db.get("SELECT id,name FROM versions WHERE tree=? AND parent_state='original'", t); if (o && o.id !== id) throw new Error(`${o.name} is already the original at the top. Set its parent first.`); return; }
    if (p.state !== 'known') return; const v = this.db.get('SELECT * FROM versions WHERE id=? AND tree=?', p.id, t); if (!v) throw new Error('The parent no longer exists'); if (v.state === 'draft') throw new Error(`${v.name} is a working copy. Save it before building on it.`);
    if (id) for (let x: Row | undefined = v; x; x = x.parent_id ? this.db.get('SELECT * FROM versions WHERE id=?', x.parent_id) : undefined) if (x.id === id) throw new Error(x.id === v.id ? 'A version cannot be its own parent' : `${v.name} descends from this version, so it cannot be its parent.`);
  }
  async save(t: string, m: VersionMeta, sources: Source[], demo: boolean): Promise<string> {
    if (new Set(sources.map(s => s.kind)).size !== sources.length) throw new Error('A version has at most one clean and one debug build'); this.place(t, null, m); const kept: Row[] = []; for (const s of sources) kept.push(await this.keep(s, demo));
    const id = newId(); this.db.tx(() => { this.db.insert('versions', { id, tree: t, state: 'saved', work_dir: null, created_at: Date.now(), ...this.place(t, null, m) }); for (const b of kept) this.db.insert('builds', { ...b, version_id: id }); }); return id;
  }
  async addBuild(id: string, s: Source, demo: boolean) { const v = this.version(id); if (v.state === 'draft') throw new Error('Save this working copy first'); if (this.db.get('SELECT 1 FROM builds WHERE version_id=? AND kind=?', id, s.kind)) throw new Error(`${v.name} already has a ${s.kind} build. Saved builds are never replaced: save a new version instead.`); this.db.insert('builds', { ...await this.keep(s, demo), version_id: id }); }
  update(id: string, m: Partial<VersionMeta>, collapsed?: boolean) { const v = this.version(id), r = this.place(v.tree, id, m); if (collapsed !== undefined) r.collapsed = collapsed ? 1 : 0; const k = Object.keys(r); if (k.length) this.db.run(`UPDATE versions SET ${k.map(x => `${x}=?`).join(',')} WHERE id=?`, ...k.map(x => r[x]), id); }
  setBest(t: string, id: string | null) { if (id && this.version(id).state === 'draft') throw new Error('Save this working copy before pinning it'); if (id) this.db.setMeta(`best:${t}`, id); else this.db.run('DELETE FROM meta WHERE k=?', `best:${t}`); }
  async remove(id: string) {
    const v = this.version(id), n = this.db.get('SELECT COUNT(*) n FROM versions WHERE parent_id=?', id)!.n; if (n) throw new Error(`${n} ${n === 1 ? 'version was' : 'versions were'} built on ${v.name}. Give ${n === 1 ? 'it' : 'them'} another parent first.`);
    const h = this.db.all('SELECT DISTINCT hash FROM builds WHERE version_id=?', id).map(r => r.hash as string); this.db.tx(() => { this.db.run('DELETE FROM versions WHERE id=?', id); if (this.db.meta(`best:${v.tree}`) === id) this.setBest(v.tree, null); }); for (const x of h) await this.drop(x);      // a working copy on disk belongs to the user and stays
  }
  /** still exactly the lanes the app started with */
  untouched(t: string) { const l = this.tree(t).lanes; return l.length === LANES.length && l.every((x, i) => x.name === LANES[i][0] && x.color === LANES[i][1]); }
  saveLane(t: string, o: { id: string | null; name: string; color: string }) { const name = clean(o.name); if (!name) throw new Error('Give the lane a name'); if (o.id) this.db.run('UPDATE lanes SET name=?, color=? WHERE id=? AND tree=?', name, o.color, o.id, t); else { if (this.db.get('SELECT COUNT(*) n FROM lanes WHERE tree=?', t)!.n >= 24) throw new Error('24 lanes are enough for one tree'); this.db.insert('lanes', { id: newId(), tree: t, name, color: o.color, pos: this.db.get('SELECT COALESCE(MAX(pos),-1)+1 n FROM lanes WHERE tree=?', t)!.n }); } }
  moveLane(t: string, id: string, by: number) { const l = this.db.all('SELECT id FROM lanes WHERE tree=? ORDER BY pos', t).map(r => r.id as string), i = l.indexOf(id); if (i < 0) return; l.splice(i, 1); l.splice(Math.max(0, Math.min(l.length, i + by)), 0, id); this.db.tx(() => l.forEach((x, pos) => this.db.run('UPDATE lanes SET pos=? WHERE id=?', pos, x))); }
  deleteLane(t: string, id: string) { this.db.run('DELETE FROM lanes WHERE id=? AND tree=?', id, t); }

  // ---- imports, forks, copies

  /** Finds every bot below a folder. A bot whose folder does not fit its package is laid out correctly in a private copy. */
  async scan(dir: string, from: string, demo: boolean): Promise<ImportSet> {
    const all = walk(dir, { limit: 20000, skip: (_, n) => ['.git', '.gradle', 'node_modules', '__MACOSX', 'build', 'matches'].includes(n) }), bots: BotEntry[] = [], token = newId(), dirOf = (r: string) => r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '', seen = new Set<string>();
    for (const f of all) {
      const n = f.rel.split('/').at(-1)!, src = n === 'RobotPlayer.java' || n === 'RobotPlayer.scala'; if (demo ? n !== 'bot.json' : !src && n !== 'RobotPlayer.class') continue;
      const folder = dirOf(f.rel), mine = all.filter(x => folder ? x.rel.startsWith(folder + '/') : !x.rel.includes('/')), j = demo ? JSON.parse(fs.readFileSync(f.abs, 'utf8')) : null, pkg: string | null = demo ? j.package : src ? /^\s*package\s+([\w.]+)/m.exec(fs.readFileSync(f.abs, 'utf8'))?.[1] ?? null : classPackage(fs.readFileSync(f.abs)); if (!pkg || !/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/.test(pkg)) continue;
      const want = pkg.replaceAll('.', '/'); let absRoot = demo ? path.dirname(f.abs) : null; if (!absRoot && (folder === want || folder.endsWith('/' + want))) absRoot = path.join(dir, ...folder.slice(0, folder.length - want.length).split('/').filter(Boolean));
      if (!absRoot) { absRoot = path.join(this.root, 'tmp', `import-${token}`, String(bots.length)); await copyFiles(mine.map(x => ({ ...x, rel: want + '/' + (folder ? x.rel.slice(folder.length + 1) : x.rel) })), absRoot); }
      const key = `${pkg} ${folder}`; if (seen.has(key)) continue; seen.add(key); const d = src ? debugOf(mine) : { debug: j ? j.debug ? 'debug' as const : 'competition' as const : 'unknown' as const, reason: j ? 'demo bot' : 'compiled files do not say' };
      bots.push({ id: `import-${bots.length}`, package: pkg, displayName: j?.name ?? pkg, label: null, kind: src ? 'source' : 'classes', root: folder || '.', absRoot, language: src ? n.endsWith('.scala') ? 'scala' : 'java' : demo ? 'java' : 'classes', debug: d.debug, debugReason: d.reason, contentHash: '', files: mine.length, modified: 0, snapshotId: null, problems: n.endsWith('.scala') ? ['Scala bots can only run with the Gradle runner in this version.'] : [] });
    }
    // sources and their own compiled output in one folder: keep the sources
    const use = bots.filter(b => b.kind === 'source' || !bots.some(x => x.kind === 'source' && x.package === b.package)); if (!use.length) throw new Error('No bot was found in there. A bot is a folder with RobotPlayer.java or RobotPlayer.class.');
    let meta: ImportSet['meta'] = null; const nf = all.find(f => f.rel === NOTE || f.rel.endsWith('/' + NOTE) && f.rel.split('/').length === 2), kinds: Record<string, BuildKind> = {}; if (nf && nf.size < 1e6) { try { const j = JSON.parse(fs.readFileSync(nf.abs, 'utf8')), s = (x: unknown, n: number) => typeof x === 'string' ? clean(x).slice(0, n) : ''; meta = { name: s(j.name, 80), author: s(j.author, 80), date: /^\d{4}-\d\d-\d\d$/.test(j.date) ? j.date : today(), notes: s(j.notes, 20000), lane: s(j.lane, 40), parent: s(j.parent, 80) }; for (const b of Array.isArray(j.builds) ? j.builds : []) if (b.kind === 'clean' || b.kind === 'debug') kinds[String(b.folder)] = b.kind; } catch { /* a foreign file with this name */ } }
    const found = use.map((b, index): FoundBuild => ({ index, package: b.package, name: b.displayName, suggested: kinds[b.root.split('/').at(-1 - (b.package.split('.').length))!] ?? kinds[b.root.split('/')[0]] ?? (b.debug === 'debug' || b.debug === 'unknown' && /_debug$/i.test(b.package) ? 'debug' : 'clean'), reason: b.debugReason, files: b.files, problem: b.problems[0] ?? null }));
    this.imports.set(token, { bots: use, from }); return { token, from, found, meta };
  }
  imported(token: string, index: number): { bot: BotEntry; from: string } { const s = this.imports.get(token), bot = s?.bots[index]; if (!s || !bot) throw new Error('This import is no longer open. Choose the files again.'); return { bot, from: s.from }; }
  unzip(file: string): string {
    if (fs.statSync(file).size > MAX_BYTES) throw new Error('This ZIP is larger than 200 MB'); let n = 0, size = 0;
    const z = unzipSync(fs.readFileSync(file), { filter: f => { if (f.name.endsWith('/')) return false; if (++n > 20000 || (size += f.originalSize) > MAX_BYTES) throw new Error('This ZIP unpacks to more than 200 MB or 20,000 files'); return true; } }), to = path.join(this.root, 'tmp', `zip-${newId()}`); let real = 0;
    for (const [name, b] of Object.entries(z)) { if ((real += b.length) > MAX_BYTES) throw new Error('This ZIP unpacks to more than 200 MB'); const p = name.replaceAll('\\', '/').split('/').filter(x => x && x !== '.'); if (!p.length || p.includes('..') || /^[A-Za-z]:/.test(name) || /^[\\/]/.test(name) || p.some(x => /[<>:"|?*\u0000-\u001f]/.test(x))) throw new Error(`This ZIP has a file with an unsafe name (${name.slice(0, 80)}). Nothing was imported.`); const t = path.join(to, ...p); if (!inside(to, t)) throw new Error('This ZIP has a file with an unsafe name. Nothing was imported.'); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, b); }
    fs.mkdirSync(to, { recursive: true }); return to;
  }
  /** clean and debug builds often share a package, and then each gets a folder of its own */
  private folders(b: Row[]): Map<string, string> { const twin = b.length > 1 && new Set(b.map(x => x.package)).size < b.length; return new Map(b.map(x => [x.id, twin ? x.kind : ''])); }
  /** A new folder with exact, writable copies. It never touches an existing folder and refuses places inside the project or the app data. */
  async copyTo(ids: string[], place: string, name: string, forbidden: string | null, demo: boolean): Promise<string> {
    if (inside(this.root, place)) throw new Error('Choose a folder outside the app\'s own data'); if (forbidden && inside(forbidden, place)) throw new Error('Choose a folder outside your Battlecode project. The app never writes into the project.');
    const rows = ids.map(i => this.buildRow(i)), from = rows.map(r => this.verified(r.id)), base = folderName(name), sub = this.folders(rows); let to = path.join(place, base); for (let n = 2; fs.existsSync(to); n++) to = path.join(place, `${base} ${n}`);
    fs.mkdirSync(to); for (const [i, r] of rows.entries()) { const s = demo && rows.length > 1 ? r.kind : sub.get(r.id)!, t = s ? path.join(to, s) : to; await copyFiles(walk(from[i]), t); }
    for (const f of walk(to)) fs.chmodSync(f.abs, 0o644);
    for (const [i, r] of rows.entries()) { const s = demo && rows.length > 1 ? r.kind : sub.get(r.id)!, want = new Set(walk(from[i]).map(f => f.rel)), got = walk(s ? path.join(to, s) : to).filter(f => want.has(f.rel)); if (hashFiles(got) !== r.hash) throw new Error(`The copy in ${to} does not match the saved version. Do not use it.`); }
    return to;
  }
  addDraft(t: string, o: { from: string; name: string; laneId: string | null; author: string; notes: string }, folder: string): string { const id = newId(); this.db.insert('versions', { id, tree: t, state: 'draft', work_dir: folder, created_at: Date.now(), ...this.place(t, null, { ...o, parent: { state: 'known', id: o.from }, date: today() }) }); return id; }
  draft(id: string) { const v = this.version(id); if (v.state !== 'draft') throw new Error('This version is already saved'); if (!fs.existsSync(v.work_dir)) throw new Error(`The working copy is gone: ${v.work_dir}. You can delete this entry, or import the files from where they are now.`); return v; }
  async saveDraft(id: string, sources: Source[], date: string, notes: string, demo: boolean) { const v = this.draft(id); if (new Set(sources.map(s => s.kind)).size !== sources.length) throw new Error('A version has at most one clean and one debug build'); const r = this.place(v.tree, id, { date, notes }), kept: Row[] = []; for (const s of sources) kept.push(await this.keep(s, demo)); this.db.tx(() => { for (const b of kept) this.db.insert('builds', { ...b, version_id: id }); this.db.run("UPDATE versions SET state='saved', work_dir=NULL, date=?, notes=? WHERE id=?", r.date, r.notes, id); }); }

  // ---- looking inside

  files(buildId: string): VersionFile[] { return walk(this.verified(buildId)).map(f => ({ path: f.rel, bytes: f.size, text: TEXT.test(f.rel) })); }
  file(buildId: string, rel: string): string { const f = walk(this.verified(buildId)).find(x => x.rel === rel); if (!f) throw new Error('This file is not part of the version'); if (!TEXT.test(rel)) throw new Error('This is a compiled file'); const s = fs.readFileSync(f.abs, 'utf8'); return s.length > 600000 ? s.slice(0, 600000) + '\n(cut here, the file is longer)' : s; }
  diff(buildId: string, against: string | null): VersionDiff {
    const b = this.buildRow(buildId), v = this.version(b.version_id), other = against ? this.buildRow(against) : v.parent_id ? this.db.all('SELECT * FROM builds WHERE version_id=?', v.parent_id).sort((x, y) => Number(y.kind === b.kind) - Number(x.kind === b.kind))[0] : null;
    if (!other) return { parent: null, note: v.parent_state === 'original' ? 'This is the original. It has no parent.' : 'The parent is unknown, so there is nothing to compare with. You can set it under Overview.', files: [] }; const pn = this.version(other.version_id).name, name = pn + (other.kind === b.kind ? '' : ` (${other.kind} build)`);
    if (b.language === 'classes' || other.language === 'classes') { const A = new Map(walk(this.verified(other.id)).map(f => [f.rel, sha(fs.readFileSync(f.abs))])), B = new Map(walk(this.verified(b.id)).map(f => [f.rel, sha(fs.readFileSync(f.abs))])); return { parent: name, note: 'At least one of the two is compiled, so only the names of changed files are shown.', files: [...new Set([...A.keys(), ...B.keys()])].sort().filter(k => A.get(k) !== B.get(k)).map(k => ({ path: k, change: !A.has(k) ? 'added' : !B.has(k) ? 'removed' : 'changed', lines: '' })) }; }
    const norm = (p: string) => (s: string) => other.package === b.package ? s : s.replaceAll(p.replaceAll('.', '/') + '/', '<bot>/').replace(new RegExp(`\\b${p.replaceAll('.', '\\.')}\\b`, 'g'), '<bot>');
    return { parent: name, note: other.package === b.package ? '' : `The packages are called ${other.package} and ${b.package}. That difference is left out.`, files: diffDirs(this.verified(other.id), this.verified(b.id), [norm(other.package), norm(b.package)], 1500) };
  }
  /** snapshots that were compiled from a saved build, or from a project folder with the very same content */
  private snaps(b: Row): string[] { return this.db.all('SELECT id FROM snapshots WHERE id=? OR bot_id=? OR (package=? AND source_hash=?)', b.snapshot_id ?? '', `ver-${b.id}`, b.package, b.content_hash).map(r => r.id as string); }
  results(id: string): VersionResults {
    const out: VersionResults = { total: { w: 0, l: 0, d: 0, n: 0 }, experiments: [], games: [] }, once = new Set<string>(), of = new Map<string, BuildKind>(); for (const b of this.db.all('SELECT * FROM builds WHERE version_id=? ORDER BY kind DESC', id)) for (const s of this.snaps(b)) of.set(s, b.kind); if (!of.size) return out;
    const q = [...of.keys()], m = q.map(() => '?').join(','), exp = new Map<string, VersionResults['experiments'][0]>();
    for (const r of this.db.all(`SELECT j.id,j.experiment_id,j.subject,j.opponent,j.version,j.side,j.map_id,j.spec_key,j.status,e.name ename,e.created_at,e.is_demo,m.name map,s.name sname,o.name oname,a.winner,a.rounds,a.replay FROM jobs j JOIN experiments e ON e.id=j.experiment_id JOIN maps m ON m.id=j.map_id JOIN snapshots s ON s.id=j.subject JOIN snapshots o ON o.id=j.opponent LEFT JOIN attempts a ON a.id=j.result_attempt WHERE j.subject IN (${m}) OR j.opponent IN (${m}) ORDER BY e.created_at DESC, j.seq`, ...q, ...q)) {
      const mine = of.has(r.subject), side = mine ? r.side : r.side === 'A' ? 'B' : 'A', kind = of.get(mine ? r.subject : r.opponent)!, key = `${r.experiment_id} ${mine} ${r.version} ${kind}`, against = mine ? r.oname : r.sname;
      const x: VersionResults['experiments'][0] = exp.get(key) ?? { id: r.experiment_id, name: r.ename, createdAt: r.created_at, role: mine ? r.version ?? 'bot' : 'opponent', kind, w: 0, l: 0, d: 0, failed: 0, against: [], isDemo: !!r.is_demo }; exp.set(key, x); if (!x.against.includes(against)) x.against.push(against);
      if (r.status !== 'done' || !r.winner) { if (['error', 'timeout', 'interrupted'].includes(r.status)) x.failed++; continue; }
      const o = r.winner === 'none' ? 'draw' : r.winner === side ? 'win' : 'loss', k = o === 'win' ? 'w' : o === 'loss' ? 'l' : 'd'; x[k]++; const spec = `${r.spec_key} ${mine}`; if (!once.has(spec)) { once.add(spec); out.total[k]++; out.total.n++; if (out.games.length < 400) out.games.push({ jobId: r.id, experimentId: r.experiment_id, mapId: r.map_id, map: r.map, against, side, outcome: o, rounds: r.rounds, replay: !!r.replay, kind, isDemo: !!r.is_demo }); }
    }
    out.experiments = [...exp.values()]; return out;
  }

  // ---- for a teammate, only on request

  export(id: string, ids: string[], notes: boolean, redact: (s: string) => string): { preview: VersionExport; data: Uint8Array } {
    const v = this.version(id), rows = ids.map(i => this.buildRow(i)); if (rows.some(r => r.version_id !== id)) throw new Error('This build belongs to another version'); const sub = this.folders(rows), base = folderName(v.name), files: Record<string, Uint8Array> = {}, folder = (r: Row) => rows.length > 1 ? r.kind : sub.get(r.id) || r.kind;
    for (const r of rows) for (const f of walk(this.verified(r.id))) files[`${folder(r)}/${f.rel}`] = fs.readFileSync(f.abs);
    const info = JSON.stringify({ tool: 'Battlebench', format: 1, name: redact(v.name), author: redact(v.author), date: v.date, lane: v.lane_id ? redact(this.db.get('SELECT name FROM lanes WHERE id=?', v.lane_id)!.name) : '', parent: v.parent_id ? redact(this.version(v.parent_id).name) : '', ...(notes ? { notes: redact(v.notes) } : {}), builds: rows.map(r => ({ folder: folder(r), kind: r.kind, package: r.package, sha256: r.hash })) }, null, 1);
    files[NOTE] = new TextEncoder().encode(info); const data = zipSync(files, { level: 6 }); return { data, preview: { file: `${base}.zip`, files: Object.entries(files).map(([name, b]) => ({ name, bytes: b.length })), info } };
  }
  write(f: string, b: Uint8Array) { writeAtomic(f, b); }
  bytes(): number { return walk(path.join(this.root, 'versions'), { limit: 500000 }).reduce((a, f) => a + f.size, 0); }
  usedBy(snapshotId: string): string | null { return this.db.get('SELECT v.name n FROM builds b JOIN versions v ON v.id=b.version_id WHERE b.snapshot_id=?', snapshotId)?.n ?? null; }
  snapshotOf(botId: string): string | null { return this.db.get('SELECT b.snapshot_id i FROM builds b JOIN snapshots s ON s.id=b.snapshot_id WHERE b.id=? AND s.removed_at IS NULL', botId.replace(/^ver-/, ''))?.i ?? null; }
  linked(buildId: string, snapshotId: string | null, problem: string | null) { this.db.run('UPDATE builds SET snapshot_id=COALESCE(?,snapshot_id), problem=? WHERE id=?', snapshotId, problem, buildId.replace(/^ver-/, '')); }
}
