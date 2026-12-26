import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { hashFiles, sha, short, walk, type Walked } from './files';
import { season, SEASONS } from './adapters';
import type { BotEntry, DebugStatus, MapEntry } from '../shared/types';

/** Reading a project without running any of its code. */

export interface Detected { season: string | null; engineVersion: string | null; clientVersion: string | null; supported: boolean; message: string; javaMajor: number; srcDirs: string[]; jvmArgs: string[]; mainClass: string | null; scalaVersion: string | null }
const text = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

export function detect(dir: string): Detected {
  const none = (message: string): Detected => ({ season: null, engineVersion: null, clientVersion: null, supported: false, message, javaMajor: 21, srcDirs: ['src'], jvmArgs: [], mainClass: null, scalaVersion: null });
  if (!fs.existsSync(dir)) return none('This folder no longer exists.');
  if (fs.existsSync(path.join(dir, 'battlebench-demo.json'))) return { ...none(''), season: 'demo', engineVersion: 'demo 1', supported: true, message: 'Demo project with invented bots, maps and results.' };
  const g = text(path.join(dir, 'build.gradle')) ?? text(path.join(dir, 'build.gradle.kts'));
  if (g === null) return none('No build.gradle in this folder. Choose the folder that holds gradlew.bat and build.gradle.');
  const year = /battlecode(\d\d)-java/.exec(g)?.[1] ?? /battlecode(\d\d)/.exec(g)?.[1];
  if (!year) return none('build.gradle does not mention a Battlecode engine.');
  const id = `bc${year}`, s = season(id), v = (f: string) => text(path.join(dir, f))?.trim() || null;
  const strings = (re: RegExp) => [...g.matchAll(re)].map(m => m[1]), run = /task\s+runJavaLocal[\s\S]*?\n}/.exec(g)?.[0] ?? '';
  return {
    season: id, engineVersion: v('engine_version.txt') ?? /battlecode\d\d-java['"]?\s*,\s*version:\s*['"]([\d.]+)/.exec(g)?.[1] ?? null, clientVersion: v('client_version.txt'),
    supported: !!s?.enabled, message: s?.enabled ? s.label : `Battlecode 20${year} is recognised, but this version of Battlebench can only run ${Object.values(SEASONS).filter(x => x.id !== 'demo').map(x => x.label).join(', ')}.`,
    javaMajor: Number(/VERSION_(\d+)/.exec(g)?.[1] ?? 21), srcDirs: strings(/srcDirs\s*=\s*\[\s*["']([^"']+)["']/g).slice(0, 1).concat().filter(Boolean).length ? strings(/srcDirs\s*=\s*\[\s*["']([^"']+)["']/g).slice(0, 1) : ['src'],
    jvmArgs: [...run.matchAll(/['"](--add-opens=[^'"]+)['"]/g)].map(m => m[1]), mainClass: /mainClass\s*=\s*['"]([^'"]+)/.exec(run)?.[1] ?? null, scalaVersion: /scala-library['"]?\s*,\s*version:\s*['"]([\d.]+)/.exec(g)?.[1] ?? null,
  };
}

/** engine jar and its library, from Gradle's download cache or a libs folder in the project */
export function findClasspath(dir: string, d: Detected): { files: string[]; problem: string | null } {
  const year = d.season?.slice(2) ?? '26', cache = path.join(process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle'), 'caches', 'modules-2', 'files-2.1');
  const jar = (group: string, name: string, version: string | null): string | null => {
    if (!version) return null; const file = `${name}-${version}.jar`;
    for (const f of walk(path.join(cache, group, name, version), { depth: 2 })) if (f.rel.endsWith(file)) return f.abs;
    for (const l of ['engine-libs', 'libs', 'lib']) if (fs.existsSync(path.join(dir, l, file))) return path.join(dir, l, file);
    return null;
  };
  const engine = jar('org.battlecode', `battlecode${year}-java`, d.engineVersion), scala = jar('org.scala-lang', 'scala-library', d.scalaVersion);
  if (!engine) return { files: [], problem: `The engine ${d.engineVersion ?? ''} is not downloaded yet. In the project folder run "gradlew.bat build" once, or let the Gradle check download it.` };
  return { files: [engine, ...(scala ? [scala] : [])], problem: null };
}

const SKIP = new Set(['.git', '.gradle', '.idea', '.vscode', 'node_modules', '__pycache__', '.venv', 'venv']);
function scan(dir: string): Walked[] { return walk(dir, { depth: 9, limit: 40000, skip: (rel, n) => SKIP.has(n) || rel === 'build' || rel === 'client' || rel === 'matches' }); }

/** package name written inside a class file (this_class) */
export function classPackage(b: Uint8Array): string | null {
  try {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength); if (v.getUint32(0) !== 0xcafebabe) return null;
    const n = v.getUint16(8), at: number[] = []; let p = 10; const len: Record<number, number> = { 3: 5, 4: 5, 5: 9, 6: 9, 7: 3, 8: 3, 9: 5, 10: 5, 11: 5, 12: 5, 15: 4, 16: 3, 17: 5, 18: 5, 19: 3, 20: 3 };
    for (let i = 1; i < n; i++) { at[i] = p; const t = v.getUint8(p); if (t === 1) p += 3 + v.getUint16(p + 1); else { const l = len[t]; if (!l) return null; p += l; if (t === 5 || t === 6) i++; } }
    const c = at[v.getUint16(p + 2)], u = at[v.getUint16(c + 1)], s = new TextDecoder().decode(b.subarray(u + 3, u + 3 + v.getUint16(u + 1)));
    return s.includes('/') ? s.slice(0, s.lastIndexOf('/')).replaceAll('/', '.') : '';
  } catch { return null; }
}
export function debugOf(files: Walked[]): { debug: DebugStatus; reason: string } {
  // a main switch (DEBUG, DBG, DEBUG_MODE) decides; side switches such as DBG_DRAW only count when there is no main one
  const all: { name: string; on: boolean }[] = [];
  for (const f of files) if (/\.(java|scala)$/.test(f.rel) && f.size < 3e6) for (const m of (text(f.abs) ?? '').matchAll(/\b(?:static\s+final|final\s+static|static)\s+boolean\s+(\w*(?:DBG|DEBUG)\w*)\s*=\s*(true|false)/gi)) all.push({ name: m[1], on: m[2] === 'true' });
  const main = all.filter(x => /^(IS_?)?(DBG|DEBUG)(_?(MODE|ON|ENABLED|BUILD))?$/i.test(x.name)), use = main.length ? main : all, on = use.find(x => x.on) ?? use[0];
  return on ? { debug: on.on ? 'debug' : 'competition', reason: `${on.name} = ${on.on} in the source` } : { debug: 'unknown', reason: 'no DEBUG or DBG switch found' };
}

export function findBots(dir: string, d: Detected): BotEntry[] {
  const out: BotEntry[] = [], all = scan(dir), rel = (p: string) => path.relative(dir, p).split(path.sep).join('/') || '.';
  const add = (o: Partial<BotEntry> & Pick<BotEntry, 'package' | 'kind' | 'absRoot' | 'language'>, files: Walked[]) => {
    const dbg = o.kind === 'source' ? debugOf(files) : { debug: 'unknown' as const, reason: /_debug$/i.test(o.package) ? 'compiled files do not say; the name ends in _debug' : 'compiled files do not say' };
    out.push({ id: short(sha(o.kind, rel(o.absRoot), o.package)), displayName: o.package, label: null, root: rel(o.absRoot), debug: dbg.debug, debugReason: dbg.reason, contentHash: hashFiles(files), files: files.length, modified: Math.max(0, ...files.map(f => f.mtime)), snapshotId: null, problems: [], ...o });
  };
  if (d.season === 'demo') {
    for (const f of all) if (f.rel.endsWith('/bot.json')) { const j = JSON.parse(text(f.abs)!); const root = path.dirname(f.abs); add({ package: j.package, displayName: j.name ?? j.package, kind: 'classes', absRoot: root, language: 'java' }, [f]); const b = out.at(-1)!; b.debug = j.debug ? 'debug' : 'competition'; b.debugReason = 'demo bot'; }
    return out;
  }
  for (const s of d.srcDirs) {
    const root = path.join(dir, s), files = walk(root, { skip: (_, n) => SKIP.has(n) });
    for (const f of files) {
      const name = f.rel.split('/').at(-1)!, folder = f.rel.includes('/') ? f.rel.slice(0, f.rel.lastIndexOf('/')) : '', mine = () => files.filter(x => x.rel.startsWith(folder + '/'));
      if (name === 'RobotPlayer.java' || name === 'RobotPlayer.scala') {
        const pkg = /^\s*package\s+([\w.]+)/m.exec(text(f.abs) ?? '')?.[1] ?? '', want = folder.replaceAll('/', '.'), problems: string[] = [];
        if (!pkg || pkg !== want) problems.push(`The file says package "${pkg || 'none'}", its folder says "${want}". It will not load.`);
        if (name.endsWith('.scala')) problems.push('Scala bots can only run with the Gradle runner in this version.');
        add({ package: want, kind: 'source', absRoot: root, language: name.endsWith('.scala') ? 'scala' : 'java', problems }, mine());
      } else if (name === 'bot.py' && folder) add({ package: folder.replaceAll('/', '.'), kind: 'source', absRoot: root, language: 'python', problems: ['Python bots are not supported in this version.'] }, mine());
    }
  }
  for (const f of all) if (f.rel.endsWith('/RobotPlayer.class')) {
    const pkg = classPackage(fs.readFileSync(f.abs)); if (!pkg) continue;
    const folder = path.dirname(f.abs), depth = pkg.split('.').length, root = path.resolve(folder, ...Array(depth).fill('..'));
    if (path.relative(root, folder).split(path.sep).join('.') !== pkg) continue;                 // moved classes do not load
    add({ package: pkg, kind: 'classes', absRoot: root, language: 'classes' }, walk(folder));
  }
  return out;
}

const MAP_DIR = 'battlecode/world/resources/';
export interface FoundMap { entry: MapEntry; read: () => Uint8Array }
export function findMaps(dir: string, d: Detected, engineJar: string | null): FoundMap[] {
  const s = season(d.season); if (!s) return [];
  const out: FoundMap[] = [], seen = new Map<string, FoundMap>();
  const add = (bytes: Uint8Array, file: string, source: string, sourceKind: MapEntry['sourceKind'], again: () => Uint8Array) => {
    const m = mapEntry(bytes, file, source, sourceKind, s.id), old = seen.get(m.id + m.name);
    if (old) { if (!old.entry.source.includes(source)) old.entry.source += `, ${source}`; return; }      // the very same file twice is one map
    const f = { entry: m, read: again }; seen.set(m.id + m.name, f); out.push(f);
  };
  if (engineJar) { const z = unzipSync(fs.readFileSync(engineJar), { filter: f => f.name.startsWith(MAP_DIR) && f.name.endsWith(s.mapExt) }); for (const [n, b] of Object.entries(z)) add(b, n.slice(MAP_DIR.length), 'built in', 'builtin', () => b); }
  for (const f of scan(dir)) if (f.rel.endsWith(s.mapExt)) { const i = f.rel.lastIndexOf('/'); add(fs.readFileSync(f.abs), f.rel.slice(i + 1), i < 0 ? 'project folder' : f.rel.slice(0, i), d.season === 'demo' ? 'demo' : 'project', () => fs.readFileSync(f.abs)); }
  const names = new Map<string, number>(); for (const f of out) names.set(f.entry.name.toLowerCase(), (names.get(f.entry.name.toLowerCase()) ?? 0) + 1);
  for (const f of out) f.entry.duplicateName = names.get(f.entry.name.toLowerCase())! > 1;
  return out.sort((a, b) => a.entry.name.localeCompare(b.entry.name, 'en', { numeric: true }));
}
export function mapEntry(bytes: Uint8Array, file: string, source: string, sourceKind: MapEntry['sourceKind'], seasonId: string): MapEntry {
  const s = season(seasonId)!, name = file.slice(0, -s.mapExt.length), base = { id: short(sha(bytes)), name, source, sourceKind, duplicateName: false, tags: [], width: 0, height: 0, symmetry: 'unknown' as const, seed: null, grid: null, mines: 0, walls: 0, dirt: 0 };
  try { const m = s.readMap(bytes); return { ...base, ...m, name, problem: m.name === name ? null : `The file is called ${name}, but the map inside is called ${m.name}. The engine refuses such maps.` }; }
  catch (e) { return { ...base, problem: `This map file cannot be read: ${e instanceof Error ? e.message : e}` }; }
}

/** commit without running git: hooks and config of a foreign repo stay out of it */
export function gitHead(dir: string): string | null {
  try { const h = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim(), ref = /^ref: (.+)$/.exec(h)?.[1]; if (!ref) return /^[0-9a-f]{40}$/.test(h) ? h : null; const loose = text(path.join(dir, '.git', ...ref.split('/')))?.trim(); return loose ?? (new RegExp(`^([0-9a-f]{40}) ${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').exec(text(path.join(dir, '.git', 'packed-refs')) ?? '')?.[1] ?? null); } catch { return null; }
}
export function findViewer(dir: string): string | null {
  for (const f of walk(path.join(dir, 'client'), { depth: 2, limit: 3000 })) if (/^battlecode.*client.*\.(exe|AppImage)$/i.test(f.rel.split('/').at(-1)!) || /^battlecode-client$/i.test(f.rel)) return f.abs;
  return null;
}
