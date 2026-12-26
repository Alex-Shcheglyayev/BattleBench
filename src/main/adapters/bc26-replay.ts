import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { Flat } from './flat';
import { readMap, WIN_TYPES } from './bc26-files';
import { DECODER, E, type ReplayDoc } from '../../shared/replay/types';

const MAX_FILE = 300e6, MAX_RAW = 1500e6;
/** Decodes a complete .bc26 file. Only data is read; nothing in a replay is ever run. A damaged end is cut off with a warning, a damaged start is an error. */
export function decode(file: Uint8Array, o: { partial?: boolean } = {}): ReplayDoc {
  if (file.byteLength > MAX_FILE) throw new Error(`This replay is ${Math.round(file.byteLength / 1e6)} MB. More than ${MAX_FILE / 1e6} MB cannot be opened.`);
  const digest = createHash('sha256').update(file).digest('hex'); let raw: Uint8Array;
  if (file[0] === 0x1f && file[1] === 0x8b) { try { raw = gunzipSync(file, { maxOutputLength: MAX_RAW }); } catch (e) { const c = (e as { code?: string }).code; throw new Error(c === 'Z_BUF_ERROR' ? 'This replay is cut off: the compressed data ends too early. The game may still be running, or the copy was interrupted.' : c === 'ERR_BUFFER_TOO_LARGE' ? 'This replay is too large when unpacked.' : 'This replay is damaged: its compressed data cannot be read.'); } } else raw = file;
  let root: Flat, ev: { p: number; n: number }; try { root = Flat.root(raw); ev = root.vec(0); } catch { throw new Error('This is not a Battlecode 2026 replay.'); }
  const warnings: string[] = [], rs: Flat[] = []; let head: Flat | null = null, match: Flat | null = null, foot: Flat | null = null, matches = 0;
  try { for (let i = 0; i < ev.n; i++) { const w = root.item(ev, i), t = w.u8(0), e = w.table(1); if (!e) continue; if (t === 1) head = e; else if (t === 2) { if (matches++ === 0) match = e; } else if (t === 3 && matches === 1) rs.push(e); else if (t === 4 && matches === 1) foot = e; } } catch { if (!head || !match) throw new Error('This is not a readable Battlecode 2026 replay.'); warnings.push('The end of this file is damaged. What comes before it is shown.'); }
  if (!head || !match) throw new Error('This file has no match in it. It is not a Battlecode 2026 replay, or it is damaged.');
  if (matches > 1) warnings.push(`This file holds ${matches} matches. The first one is shown.`);
  if (!foot && !o.partial) warnings.push('The end of the match is missing. There is no official result.');
  const mt = match.table(0); if (!mt) throw new Error('This replay has no map in it.'); const info = readMap(raw, mt), W = info.width, tiles = W * info.height, wv = mt.vec(5), dv = mt.vec(6), walls = new Uint8Array(raw.subarray(wv.p, wv.p + tiles)), dirt = new Uint8Array(raw.subarray(dv.p, dv.p + tiles)), mt8 = mt.table(8), mx = mt8 ? mt8.ints(0) : [], my = mt8 ? mt8.ints(1) : [];
  const v = head.v, T = head.vec(1), teams = [0, 1].map(i => i < T.n ? { name: head!.item(T, i).str(0) ?? '', package: head!.item(T, i).str(1) ?? '' } : { name: '', package: '' });

  // first pass: how much there is
  let R = 0, rows = 0, acts = 0, dead = 0; const rv: { p: number; n: number }[] = [];
  try { for (const r of rs) { const t = r.vec(8); let a = 0; for (let i = 0; i < t.n; i++) a += r.item(t, i).vec(10).n; dead += r.vec(9).n; rows += t.n; acts += a; rv.push(t); R++; } } catch { warnings.push(`The file is damaged after round ${R ? rs[R - 1].i32(10) : 0}. What comes before it is shown.`); }
  if (rows > 20e6 || acts > 60e6) throw new Error('This replay is too large to show.');
  const d: ReplayDoc = { decoder: DECODER, season: 'bc26', digest, bytes: file.byteLength, specVersion: head.str(0) ?? '', teams, map: { name: info.name, width: W, height: info.height, seed: info.seed, symmetry: info.symmetry, walls, dirt, mines: mx.map((x, i) => x + W * my[i]) }, maxRounds: match.i32(1),
    winner: null, winType: -1, reason: 'No official result in this file', total: 0, finished: !!foot, warnings, rounds: new Int32Array(R), roundRow: new Uint32Array(R + 1), unit: new Uint16Array(rows), hp: new Int16Array(rows), load: new Int32Array(rows), mc: new Int16Array(rows), tc: new Int16Array(rows), ac: new Int16Array(rows), bc: new Int32Array(rows), x: new Uint8Array(rows), y: new Uint8Array(rows), dir: new Uint8Array(rows), coop: new Uint8Array(rows),
    rowEv: new Uint32Array(rows + 1), ev: new Uint8Array(acts), ea: new Int32Array(acts), eb: new Int32Array(acts), ec: new Int32Array(acts), strings: [], diedOff: new Uint32Array(R + 1), died: new Uint16Array(dead), totals: new Int32Array(R * 16), id: new Int32Array(0), team: new Int8Array(0), kind: new Uint8Array(0), born: new Int32Array(0), bornRow: new Int32Array(0), bx: new Uint8Array(0), by: new Uint8Array(0), bdir: new Uint8Array(0), parent: new Int32Array(0), gone: new Int32Array(0), goneRow: new Int32Array(0), how: new Uint8Array(0), unitOff: new Uint32Array(0), unitRows: new Uint32Array(rows) };
  const U: { id: number; team: number; kind: number; born: number; row: number; x: number; y: number; dir: number; by: number; gone: number; goneRow: number; how: number }[] = [], at = new Map<number, number>(), text = new Map<string, number>(); let odd = 0;
  const add = (p: number, born: number, row: number, by: number) => { const id = v.getUint16(p, true), team = v.getInt8(p + 6); at.set(id, U.length); U.push({ id, team: team === 1 ? 0 : team === 2 ? 1 : 2, kind: v.getInt8(p + 7), born, row, x: v.getUint8(p + 2), y: v.getUint8(p + 3), dir: v.getUint8(p + 4), by, gone: -1, goneRow: -1, how: 0 }); return U.length - 1; };
  const find = (id: number, row: number): number => { const u = at.get(id); if (u !== undefined) return u; odd++; at.set(id, U.length); U.push({ id, team: 2, kind: 0, born: -1, row, x: 0, y: 0, dir: 0, by: -1, gone: -1, goneRow: -1, how: 0 }); return U.length - 1; };
  const it = mt.table(3), iv = it?.vec(0); if (iv) for (let i = 0; i < iv.n; i++) add(iv.p + 8 * i, 0, -1, -1);
  let k = 0, a = 0, z = 0;
  for (let q = 0; q < R; q++) {
    const r = rs[q], round = r.i32(10), t = rv[q]; d.rounds[q] = round; d.roundRow[q] = k;
    for (let i = 0; i < t.n; i++, k++) {
      const w = r.item(t, i), me = find(w.i32(0), k), ty = w.vec(10), ac = w.vec(11); d.unit[k] = me; d.hp[k] = w.i32(1); d.load[k] = w.i32(2); d.mc[k] = w.i32(3); d.tc[k] = w.i32(4); d.ac[k] = w.i32(5); d.bc[k] = w.i32(6); d.x[k] = w.u8(7); d.y[k] = w.u8(8); d.dir[k] = w.u8(9); d.coop[k] = w.u8(12); d.rowEv[k] = a;
      for (let j = 0; j < ac.n; j++, a++) {
        const e = v.getUint8(ty.p + j), p = e === E.label ? 0 : w.unionStruct(ac, j); d.ev[a] = e; const u16 = (o = 0) => v.getUint16(p + o, true);
        switch (e) {
          case E.feed: case E.attack: case E.grab: d.ea[a] = find(u16(), k); break;
          case E.collide: case E.placeDirt: case E.breakDirt: case E.pickup: case E.scratch: case E.squeak: d.ea[a] = u16(); break;
          case E.cheese: case E.pounce: d.ea[a] = u16(); d.eb[a] = u16(2); break;
          case E.transfer: case E.damage: case E.stun: case E.throw: d.ea[a] = find(u16(), k); d.eb[a] = u16(2); break;
          case E.placeTrap: d.ea[a] = u16(); d.eb[a] = v.getInt8(p + 2) - 1; d.ec[a] = v.getUint8(p + 3); break;
          case E.removeTrap: case E.trigger: d.ea[a] = u16(); d.eb[a] = v.getInt8(p + 2) - 1; break;
          case E.spawn: d.ea[a] = add(p, round, k, me); break;
          case E.die: { const u = find(u16(), k); d.ea[a] = u; d.eb[a] = v.getInt8(p + 2); if (U[u].gone < 0) { U[u].gone = round; U[u].goneRow = k; U[u].how = d.eb[a] === 1 ? 2 : 1; } break; }
          case E.label: { const s = w.itemStr(ac, j) ?? ''; let n = text.get(s); if (n === undefined) { n = d.strings.length; d.strings.push(s); text.set(s, n); } d.ea[a] = n; break; }
          case E.dot: d.ea[a] = u16(); d.eb[a] = v.getInt32(p + 4, true); break;
          case E.line: d.ea[a] = u16(); d.eb[a] = u16(2); d.ec[a] = v.getInt32(p + 4, true); break;
        }
      }
    }
    d.diedOff[q] = z; const dl = r.vec(9); for (let i = 0; i < dl.n; i++) { const u = find(v.getInt32(dl.p + 4 * i, true), k - 1); d.died[z++] = u; if (U[u].gone < 0) { U[u].gone = round; U[u].goneRow = k - 1; U[u].how = 3; } }
    const f = [r.ints(1), r.ints(2), r.ints(3), r.ints(3), r.ints(4), r.ints(5), r.ints(6), r.ints(7)]; for (const s of [0, 1]) for (let i = 0; i < 8; i++) { const n = f[i][s] ?? 0; d.totals[(q * 2 + s) * 8 + i] = i === 2 ? n % 10 : i === 3 ? Math.floor(n / 10) : n; }        // the engine packs kings + 10 x bank
  }
  d.roundRow[R] = k; d.rowEv[k] = a; d.diedOff[R] = z;
  const n = U.length, col = <A extends { [i: number]: number }>(o: A, f: (u: typeof U[0]) => number) => { U.forEach((u, i) => { o[i] = f(u); }); return o; };
  if (n > 65535) throw new Error('This replay has too many units to show.');
  d.id = col(new Int32Array(n), u => u.id); d.team = col(new Int8Array(n), u => u.team); d.kind = col(new Uint8Array(n), u => u.kind); d.born = col(new Int32Array(n), u => u.born); d.bornRow = col(new Int32Array(n), u => u.row); d.bx = col(new Uint8Array(n), u => u.x); d.by = col(new Uint8Array(n), u => u.y); d.bdir = col(new Uint8Array(n), u => u.dir); d.parent = col(new Int32Array(n), u => u.by); d.gone = col(new Int32Array(n), u => u.gone); d.goneRow = col(new Int32Array(n), u => u.goneRow); d.how = col(new Uint8Array(n), u => u.how);
  d.unitOff = new Uint32Array(n + 1); for (let i = 0; i < rows; i++) d.unitOff[d.unit[i] + 1]++; for (let i = 0; i < n; i++) d.unitOff[i + 1] += d.unitOff[i]; const fill = d.unitOff.slice(); for (let i = 0; i < rows; i++) d.unitRows[fill[d.unit[i]]++] = i;
  if (odd) warnings.push(`${odd} units act without a record of how they appeared.`);
  d.total = R ? d.rounds[R - 1] : 0; if (foot) { const w = foot.i8(0); d.winner = w === 1 ? 'A' : w === 2 ? 'B' : null; d.winType = foot.i8(1); d.reason = WIN_TYPES[d.winType] ?? `Unknown reason ${d.winType}`; d.total = foot.i32(2); if (d.total !== (R ? d.rounds[R - 1] : 0)) warnings.push(`The result says ${d.total} rounds, the file holds ${R}.`); }
  return d;
}
/** everything that can be handed over between threads without a copy */
export const buffers = (d: ReplayDoc): ArrayBuffer[] => [...new Set([d.map.walls, d.map.dirt, ...Object.values(d)].filter((x): x is Uint8Array => ArrayBuffer.isView(x)).map(x => x.buffer as ArrayBuffer))];
