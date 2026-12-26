import { gunzipSync } from 'fflate';
import { Flat } from './flat';
import type { MapEntry, ReplayMetrics } from '../../shared/types';

/** Readers for the Battlecode 2026 map (.map26) and replay (.bc26) files. Field numbers follow the order in the public battlecode.fbs, checked with engine 1.2.4. */
export type MapData = Pick<MapEntry, 'name' | 'width' | 'height' | 'symmetry' | 'seed' | 'grid' | 'mines' | 'walls' | 'dirt'>;

export function readMap(b: Uint8Array, at?: Flat): MapData { return mapTable(at ?? Flat.root(b)); }
function mapTable(t: Flat): MapData {
  const name = t.str(0), size = t.struct(1);
  if (!name || !size) throw new Error('no map name or size in this file');
  const width = t.v.getInt32(size, true), height = t.v.getInt32(size + 4, true);
  if (width < 1 || height < 1 || width > 200 || height > 200) throw new Error(`impossible map size ${width}x${height}`);
  const n = width * height, g = new Array<string>(n).fill('.'), w = t.vec(5), d = t.vec(6);
  if (w.n !== n || d.n !== n) throw new Error(`terrain has ${w.n} tiles, the size says ${n}`);
  let walls = 0, dirt = 0;
  for (let i = 0; i < n; i++) { if (t.v.getUint8(w.p + i)) { g[i] = '#'; walls++; } else if (t.v.getUint8(d.p + i)) { g[i] = 'd'; dirt++; } }
  const m = t.table(8), mx = m ? m.ints(0) : [], my = m ? m.ints(1) : [];
  mx.forEach((x, i) => { const p = x + width * my[i]; if (p >= 0 && p < n) g[p] = 'm'; });
  for (const s of bodies(t)) { const p = s.x + width * s.y; if (p < n) g[p] = s.type === 3 ? 'c' : s.team === 1 ? 'a' : s.team === 2 ? 'b' : g[p]; }
  return { name, width, height, symmetry: (['rotation', 'horizontal', 'vertical'] as const)[t.i32(2)] ?? 'unknown', seed: t.i32(4), grid: g.join(''), mines: mx.length, walls, dirt };
}
interface Body { id: number; x: number; y: number; team: number; type: number }
const spawn = (v: DataView, p: number): Body => ({ id: v.getUint16(p, true), x: v.getUint8(p + 2), y: v.getUint8(p + 3), team: v.getInt8(p + 6), type: v.getInt8(p + 7) });
function bodies(map: Flat): Body[] { const t = map.table(3); if (!t) return []; const { p, n } = t.vec(0), o: Body[] = []; for (let i = 0; i < n; i++) o.push(spawn(map.v, p + 8 * i)); return o; }

export const WIN_TYPES = ['Resignation or rule-based forfeit', 'All enemy rat kings destroyed', 'All enemy rat kings destroyed after a backstab', 'More points at the end', 'Tiebreak: more robots alive', 'Tiebreak: more cheese', 'Tie', 'Coin flip'];
export interface ReplayResult { teamA: string; teamB: string; map: MapData; winner: 'A' | 'B' | null; winType: number; reason: string; rounds: number; specVersion: string }

function open(file: Uint8Array): { root: Flat; ev: { p: number; n: number } } {
  const b = file[0] === 0x1f && file[1] === 0x8b ? gunzipSync(file) : file, root = Flat.root(b), ev = root.vec(0);
  if (ev.n < 4) throw new Error('replay is incomplete: it has no match in it');
  return { root, ev };
}
function parts(file: Uint8Array) {
  const { root, ev } = open(file); let head: Flat | null = null, match: Flat | null = null, foot: Flat | null = null, matches = 0; const rounds: Flat[] = [];
  for (let i = 0; i < ev.n; i++) { const w = root.item(ev, i), t = w.u8(0), e = w.table(1); if (!e) continue; if (t === 1) head = e; else if (t === 2) { match = e; matches++; } else if (t === 3) rounds.push(e); else if (t === 4) foot = e; }
  if (!head || !match || !foot) throw new Error('replay is incomplete: start or end of the match is missing');
  if (matches !== 1) throw new Error(`replay holds ${matches} matches, expected one`);
  return { head, match, foot, rounds };
}
/** the official result, and nothing derived */
export function readResult(file: Uint8Array): ReplayResult {
  const { head, match, foot } = parts(file), t = head.vec(1), pkg = (i: number) => i < t.n ? head.item(t, i).str(1) ?? '' : '', w = foot.i8(0), type = foot.i8(1);
  return { teamA: pkg(0), teamB: pkg(1), map: mapTable(match.table(0)!), winner: w === 1 ? 'A' : w === 2 ? 'B' : null, winType: type, reason: WIN_TYPES[type] ?? `Unknown reason ${type}`, rounds: foot.i32(2), specVersion: head.str(0) ?? '' };
}

export const CHECKPOINTS = [30, 50, 100, 200];
/** Numbers out of the replay. See METRICS in shared/metrics.ts for what each one means and which are inferred. */
export function readMetrics(file: Uint8Array): ReplayMetrics {
  const { head, match, foot, rounds } = parts(file), team = new Map<number, number>(), kind = new Map<number, number>(), alive = new Set<number>(), last = new Map<number, { x: number; y: number; hp: number }>();
  const map = match.table(0)!, home: ({ x: number; y: number }[])[] = [[], []], T = head.vec(1);
  for (const s of bodies(map)) if (s.team === 1 || s.team === 2) { team.set(s.id, s.team - 1); kind.set(s.id, s.type); alive.add(s.id); if (s.type === 2) home[s.team - 1].push(s); }
  const deaths = [0, 0], still = [0, 0], turnsN = [0, 0]; let contact: number | null = null;
  const out: ReplayMetrics = { rounds: foot.i32(2), teams: [0, 1].map(i => ({ name: i < T.n ? head.item(T, i).str(0) ?? '' : '', package: i < T.n ? head.item(T, i).str(1) ?? '' : '' })), checkpoints: [], firstContact: null, series: { round: [], delivered: [[], []], units: [[], []] } };
  const die = (id: number) => { if (alive.delete(id)) { const t = team.get(id); if (t !== undefined) deaths[t]++; last.delete(id); } };
  const v = head.v;
  for (const r of rounds) {
    const id = r.i32(10), turns = r.vec(8), kingHp = [0, 0], near = [0, 0];
    for (let i = 0; i < turns.n; i++) {
      const t = r.item(turns, i), me = t.i32(0), acts = t.vec(11), types = t.vec(10);
      for (let k = 0; k < acts.n; k++) {
        const a = v.getUint8(types.p + k); if (a > 21 || a === 0) continue;
        const p = t.unionStruct(acts, k);
        if (a === 20) { const s = spawn(v, p); if (s.team === 1 || s.team === 2) { team.set(s.id, s.team - 1); kind.set(s.id, s.type); alive.add(s.id); } }
        else if (a === 21) die(v.getUint16(p, true));
        else if (a === 16) kind.set(me, 2);
        else if (contact === null && (a === 2 || a === 3)) { const x = team.get(me), y = team.get(v.getUint16(p, true)); if (x !== undefined && y !== undefined && x !== y) contact = id; }
      }
      const side = team.get(me); if (side === undefined || !alive.has(me)) continue;
      const x = t.u8(7), y = t.u8(8), hp = t.i32(1), before = last.get(me);
      if (kind.get(me) !== 2) { turnsN[side]++; if (before && before.x === x && before.y === y) still[side]++; }
      last.set(me, { x, y, hp });
    }
    for (const d of r.ints(9)) die(d);
    const delivered = r.ints(1), packed = r.ints(3), babies = r.ints(4);
    if (id % 5 === 0 || CHECKPOINTS.includes(id)) { out.series.round.push(id); for (const s of [0, 1]) { out.series.delivered[s].push(delivered[s] ?? 0); out.series.units[s].push((babies[s] ?? 0) + (packed[s] ?? 0) % 10); } }
    if (CHECKPOINTS.includes(id)) {
      for (const [m, p] of last) { const s = team.get(m)!; if (kind.get(m) === 2) kingHp[s] += p.hp; else if (home[s].some(h => Math.max(Math.abs(h.x - p.x), Math.abs(h.y - p.y)) <= 5)) near[s]++; }
      const two = (f: (s: 0 | 1) => number | null): [number | null, number | null] => [f(0), f(1)], n = (a: number[], s: number) => a[s] ?? null;
      out.checkpoints.push({ round: id, values: {
        delivered: two(s => n(delivered, s)), bank: two(s => packed[s] === undefined ? null : Math.floor(packed[s] / 10)), babies: two(s => n(babies, s)), kings: two(s => packed[s] === undefined ? null : packed[s] % 10),
        kingHealth: two(s => kingHp[s]), deaths: two(s => deaths[s]), stationary: two(s => turnsN[s] ? 100 * still[s] / turnsN[s] : null), nearSpawn: two(s => near[s]) } });
    }
  }
  out.firstContact = contact;
  return out;
}
