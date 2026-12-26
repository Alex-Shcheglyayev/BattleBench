import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * The pictures of the official Battlecode client, read from the copy that the user already has. None of them are part of this app.
 * The file is only read, never run. The client is a Tauri program: it carries its web files compressed with Brotli, listed in a table of
 * (name, length of name, data, length of data), each a 64 bit number. A client that is unpacked, or built from source, has plain files.
 */
export type Art = Record<string, Uint8Array>;
export const WANTED = /^(?:icons\/(?:cat_trap|cheese_64x64|cheese_mine|rat_trap)|robots\/(?:squeak|cat\/cat_(?:feed_|scratch_|pounce_)?\d|(?:cheddar|plum)\/rat_(?:\d|king)_64x64))\.png$/;
const DIR = 'static/img/', png = (b: Uint8Array) => b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47, LIMIT = 40e6;

export function readArt(viewer: string): Art { const o = fs.statSync(viewer).size < 400e6 ? fromProgram(fs.readFileSync(viewer)) : {}; return Object.keys(o).length ? o : fromFolder(path.dirname(viewer)); }
export function fromFolder(dir: string): Art {
  const o: Art = {}; for (const base of ['', 'dist', 'src', 'resources', path.join('resources', 'app')]) { const root = path.join(dir, base, ...DIR.split('/')); if (!fs.existsSync(root)) continue; for (const f of fs.readdirSync(root, { recursive: true, encoding: 'utf8' })) { const n = f.split(path.sep).join('/'); if (!WANTED.test(n)) continue; const b = fs.readFileSync(path.join(root, f)); if (png(b)) o[n] = new Uint8Array(b); } if (Object.keys(o).length) break; } return o;
}
/** Only 64 bit Windows programs. Everything read is checked against the size of the file, and only PNG pictures with a known name are taken. */
export function fromProgram(b: Buffer): Art {
  const o: Art = {}; if (b.length < 1024 || b.toString('latin1', 0, 2) !== 'MZ') return o; const pe = b.readUInt32LE(60); if (pe + 264 > b.length || b.toString('latin1', pe, pe + 4) !== 'PE\0\0' || b.readUInt16LE(pe + 24) !== 0x20b) return o;
  const n = b.readUInt16LE(pe + 6), opt = b.readUInt16LE(pe + 20), base = Number(b.readBigUInt64LE(pe + 48)), S: { v: number; r: number; n: number }[] = []; for (let i = 0; i < Math.min(n, 96); i++) { const p = pe + 24 + opt + 40 * i; if (p + 40 > b.length) break; const r = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 16); if (r + size <= b.length) S.push({ v: b.readUInt32LE(p + 12), r, n: size }); }
  const at = (p: number, size: number) => { const s = S.find(x => p >= x.v && p + size <= x.v + x.n); return s ? s.r + p - s.v : -1; }, addr = (i: number) => { const hi = b.readUInt32LE(i + 4); return hi > 0xffff ? -1 : hi * 4294967296 + b.readUInt32LE(i) - base; };
  for (const s of S) for (let i = s.r + (8 - s.r % 8) % 8; i + 32 <= s.r + s.n; i += 8) {
    const len = b.readUInt32LE(i + 8); if (len < 12 || len > 120 || b.readUInt32LE(i + 12)) continue; const p = addr(i); if (p <= 0) continue; const k = at(p, len); if (k < 0) continue; const name = b.toString('latin1', k, k + len).replace(/^\/+/, ''); if (!name.startsWith(DIR) || !WANTED.test(name.slice(DIR.length)) || o[name.slice(DIR.length)]) continue;
    const size = b.readUInt32LE(i + 24), d = addr(i + 16), f = d > 0 && size > 0 && size < LIMIT && !b.readUInt32LE(i + 28) ? at(d, size) : -1; if (f < 0) continue; const raw = b.subarray(f, f + size); try { const x = png(raw) ? raw : zlib.brotliDecompressSync(raw, { maxOutputLength: LIMIT }); if (png(x)) o[name.slice(DIR.length)] = new Uint8Array(x); } catch { /* not a picture after all */ }
  }
  return o;
}
