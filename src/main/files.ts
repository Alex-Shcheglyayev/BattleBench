import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const sha = (...x: (string | Uint8Array)[]) => { const h = createHash('sha256'); for (const p of x) { h.update(typeof p === 'string' ? Buffer.from(p) : p); h.update('\0'); } return h.digest('hex'); };
export const short = (h: string) => h.slice(0, 16);

export interface Walked { rel: string; abs: string; size: number; mtime: number }
/** Files below dir, never following links. `skip` sees the relative folder path. Stops at `limit` files. */
export function walk(dir: string, opts: { skip?: (rel: string, name: string) => boolean; keep?: (rel: string) => boolean; depth?: number; limit?: number } = {}): Walked[] {
  const out: Walked[] = [], limit = opts.limit ?? 60000;
  const go = (d: string, rel: string, depth: number) => {
    let list: fs.Dirent[]; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    list.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const e of list) {
      if (out.length >= limit) return;
      const r = rel ? `${rel}/${e.name}` : e.name, abs = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < (opts.depth ?? 20) && !opts.skip?.(r, e.name)) go(abs, r, depth + 1); }
      else if (e.isFile() && (!opts.keep || opts.keep(r))) { try { const s = fs.statSync(abs); out.push({ rel: r, abs, size: s.size, mtime: s.mtimeMs }); } catch { /* vanished */ } }
    }
  };
  go(dir, '', 0);
  return out;
}
export function hashFiles(files: Walked[]): string { const h = createHash('sha256'); for (const f of files) { h.update(f.rel); h.update('\0'); h.update(fs.readFileSync(f.abs)); h.update('\0'); } return h.digest('hex'); }
export async function copyFiles(files: Walked[], to: string): Promise<void> {
  const made = new Set<string>();
  for (const f of files) { const t = path.join(to, ...f.rel.split('/')), d = path.dirname(t); if (!made.has(d)) { await fsp.mkdir(d, { recursive: true }); made.add(d); } await fsp.copyFile(f.abs, t); }
}
export function dirSize(dir: string): number { return walk(dir, { limit: 500000 }).reduce((a, f) => a + f.size, 0); }
/** write next to the target, then rename: a reader sees the old file or the whole new one */
export function writeAtomic(file: string, data: string | Uint8Array) { fs.mkdirSync(path.dirname(file), { recursive: true }); const t = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; fs.writeFileSync(t, data); fs.renameSync(t, file); }
export function inside(parent: string, child: string): boolean { const r = path.relative(path.resolve(parent), path.resolve(child)); return r === '' || !r.startsWith('..') && !path.isAbsolute(r); }
export async function freeBytes(dir: string): Promise<number | null> { try { const s = await fsp.statfs(dir); return s.bavail * s.bsize; } catch { return null; } }
export async function removeDir(root: string, dir: string) { if (!inside(root, dir) || path.resolve(root) === path.resolve(dir)) throw new Error('refusing to delete outside the app data folder'); await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
