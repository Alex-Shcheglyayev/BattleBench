import { heard } from './query';
import type { ReplayDoc, Rules } from './types';
import { roundIndex } from './types';
import { Tape } from './world';

/**
 * What a bot says about itself, one record for each thing. Records are claims of the bot: the engine did not check them. They come from lines the bot printed
 * (`@bb1|...`, see docs/TRACING.md) or from a side file with the same content. A clean game has none, and everything else in the viewer works without them.
 */
export type TraceType = 'sense' | 'send' | 'read' | 'write' | 'target' | 'decide' | 'act' | 'state';
export const TRACE_TYPES: TraceType[] = ['sense', 'send', 'read', 'write', 'target', 'decide', 'act', 'state'];
export interface Ref { r: number; u: number; s: number }
export interface TraceEvent { n: number; r: number; u: number; s: number; side: 'A' | 'B'; t: TraceType; ch?: 'array' | 'squeak' | 'memory'; i?: number; raw?: number; x?: number; y?: number; id?: number; src?: Ref; text?: string; rule?: string; not?: string; ok?: boolean; until?: number; bc?: number; extra?: Record<string, string> }
export interface TraceHead { format: 'battlebench-trace'; v: 1; replay: string; engine: string; map: string; seed: number | null; side: 'A' | 'B' | 'both'; bots: [string, string]; units: 'all' | number[]; dropped: number; cut: boolean }
export interface Trace { head: TraceHead; events: TraceEvent[]; bad: number }
export const MAX_EVENTS = 400000, MAX_LINE = 2000;
export const refOf = (e: TraceEvent): Ref => ({ r: e.r, u: e.u, s: e.s }), refKey = (r: Ref) => `${r.r}.${r.u}.${r.s}`;

const num = (s: string | undefined) => s !== undefined && /^-?\d{1,10}$/.test(s) ? Number(s) : undefined, ref = (s: string | undefined): Ref | undefined => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(s ?? ''); return m ? { r: Number(m[1]), u: Number(m[2]), s: Number(m[3]) } : undefined; };
const KNOWN = new Set(['ch', 'i', 'raw', 'x', 'y', 'id', 'src', 'text', 'rule', 'not', 'ok', 'until', 'bc']);
/** one printed line, or null when it is not a trace line; 'bad' when it claims to be one and is not readable */
export function readLine(line: string, n: number): TraceEvent | null | 'bad' {
  const m = /^\[([AB]): #(\d+)@(\d+)\] @bb1\|(\d+)\|(\w+)(\|.*)?$/.exec(line); if (!m) return line.includes('@bb1|') ? 'bad' : null; if (line.length > MAX_LINE || !TRACE_TYPES.includes(m[5] as TraceType)) return 'bad';
  const f: Record<string, string> = {}; for (const p of (m[6] ?? '').split('|')) { const k = p.indexOf('='); if (k > 0) f[p.slice(0, k)] = p.slice(k + 1); }
  const e: TraceEvent = { n, side: m[1] as 'A' | 'B', u: Number(m[2]), r: Number(m[3]), s: Number(m[4]), t: m[5] as TraceType }; if (f.ch === 'array' || f.ch === 'squeak' || f.ch === 'memory') e.ch = f.ch; for (const k of ['i', 'raw', 'x', 'y', 'id', 'until', 'bc'] as const) { const v = num(f[k]); if (v !== undefined) e[k] = v; } const s = ref(f.src); if (s) e.src = s; for (const k of ['text', 'rule', 'not'] as const) if (f[k]) e[k] = f[k]; if (f.ok) e.ok = f.ok === '1'; const x = Object.entries(f).filter(([k]) => !KNOWN.has(k)); if (x.length) e.extra = Object.fromEntries(x); return e;
}
/** the printed output of a game. Its order is the order in which things happened. */
export function fromOutput(text: string, d: ReplayDoc, engine: string): Trace | null {
  const events: TraceEvent[] = []; let bad = 0, dropped = 0; for (const l of text.split(/\r?\n/)) { if (!l.includes('@bb1|')) continue; if (events.length >= MAX_EVENTS) { dropped++; continue; } const e = readLine(l, events.length); if (e === 'bad') bad++; else if (e) events.push(e); } if (!events.length) return null;
  const sides = new Set(events.map(e => e.side)); return { bad, events, head: { format: 'battlebench-trace', v: 1, replay: d.digest, engine, map: d.map.name, seed: d.map.seed, side: sides.size > 1 ? 'both' : [...sides][0], bots: [d.teams[0].package, d.teams[1].package], units: 'all', dropped, cut: text.includes('[output truncated due to team output limit]') } };
}
export function fromFile(text: string): Trace {
  const l = text.split(/\r?\n/).filter(Boolean); let head: TraceHead; try { head = JSON.parse(l[0] ?? '') as TraceHead; } catch { throw new Error('This is not a trace file: its first line cannot be read.'); }
  if (head?.format !== 'battlebench-trace') throw new Error('This is not a trace file.'); if (head.v !== 1) throw new Error(`This trace has format ${head.v}. This version of the app reads format 1.`); if (l.length > MAX_EVENTS + 1) throw new Error(`This trace has more than ${MAX_EVENTS.toLocaleString('en-US')} records.`);
  const events: TraceEvent[] = []; let bad = 0; for (const s of l.slice(1)) { try { const e = JSON.parse(s) as TraceEvent; if (typeof e.r !== 'number' || typeof e.u !== 'number' || typeof e.s !== 'number' || !TRACE_TYPES.includes(e.t) || e.side !== 'A' && e.side !== 'B') bad++; else events.push({ ...e, n: events.length }); } catch { bad++; } } return { head, events, bad };
}
export const toFile = (t: Trace) => [JSON.stringify(t.head), ...t.events.map(({ n: _n, ...e }) => JSON.stringify(e))].join('\n') + '\n';
/** Reasons why a trace does not belong to this replay. Empty = it fits. A trace of another run is never shown as evidence for this one. */
export function mismatch(t: Trace, d: ReplayDoc): string[] {
  const o: string[] = [], h = t.head; if (h.replay !== d.digest) o.push('It was recorded in another run (the replay has another fingerprint).'); if (h.map !== d.map.name || h.seed !== d.map.seed) o.push(`It is about the map ${h.map} with seed ${h.seed}, this replay is ${d.map.name} with seed ${d.map.seed}.`); if (h.bots[0] !== d.teams[0].package || h.bots[1] !== d.teams[1].package) o.push(`It is about ${h.bots.join(' against ')}.`);
  const team = new Map<number, number>(); d.id.forEach((id, i) => team.set(id, d.team[i])); const odd = t.events.find(e => team.get(e.u) !== (e.side === 'A' ? 0 : 1) || e.r > d.total); if (odd) o.push(`It has a record of unit ${odd.u} in round ${odd.r}, which does not fit this replay.`); return o;
}

/** how one record was connected to the one before it */
export type Link = 'named' | 'order' | 'start' | 'broken' | 'ambiguous';
export interface Step { e: TraceEvent | null; link: Link; why: string; age: number; options?: TraceEvent[]; note?: string }
export class TraceIndex {
  readonly key = new Map<string, TraceEvent>(); readonly unit = new Map<number, TraceEvent[]>(); private writes = new Map<string, TraceEvent[]>(); private sends: TraceEvent[] = [];
  constructor(readonly t: Trace, readonly d: ReplayDoc, readonly R: Rules) { for (const e of t.events) { this.key.set(refKey(e), e); this.unit.set(e.u, [...(this.unit.get(e.u) ?? [])]); this.unit.get(e.u)!.push(e); if (e.t === 'write' && e.i !== undefined) { const k = `${e.side}${e.i}`; if (!this.writes.has(k)) this.writes.set(k, []); this.writes.get(k)!.push(e); } if (e.t === 'send') this.sends.push(e); } }
  /** true when nothing can be missing between two records: every unit was traced and no record was lost */
  get complete() { return this.t.head.units === 'all' && !this.t.head.dropped && !this.t.head.cut && !this.t.bad; }
  /** the record that `e` got its content from */
  private before(e: TraceEvent): Omit<Step, 'age'> {
    if (e.src) { const s = this.key.get(refKey(e.src)); if (!s) return { e: null, link: 'broken', why: `Names record ${refKey(e.src)} as its source (unit ${e.src.u}, round ${e.src.r}). That record is not in the trace.` }; if (s.n >= e.n) return { e: null, link: 'broken', why: `Names a source that was recorded later (${refKey(e.src)}). That cannot be right.` }; return { e: s, link: 'named', why: 'The bot named this source.' }; }
    if (e.t === 'read' && e.ch === 'array' && e.i !== undefined) {
      const w = (this.writes.get(`${e.side}${e.i}`) ?? []).filter(x => x.n < e.n), last = w.at(-1); if (!last) return { e: null, link: 'broken', why: `Nobody was recorded writing slot ${e.i} before this.` };
      if (last.raw !== undefined && e.raw !== undefined && last.raw !== e.raw) return { e: null, link: 'ambiguous', why: `The last recorded write to slot ${e.i} was ${last.raw}, but ${e.raw} was read. A write is missing from the trace.`, options: w.slice(-3) };
      if (!this.complete) return { e: null, link: 'ambiguous', why: `The trace is not complete, so another king may have written slot ${e.i} in between.`, options: w.slice(-3) };
      const older = w.at(-2); return { e: last, link: 'order', why: `The last write to slot ${e.i} before this read, by the order of the game.`, note: older ? `It replaced ${older.raw ?? 'an older value'}, written by unit ${older.u} in round ${older.r}.` : undefined };
    }
    if (e.t === 'read' && e.ch === 'squeak') {
      const tape = new Tape(this.d), idx = new Map<number, number>(); this.d.id.forEach((id, i) => idx.set(id, i)); const me = idx.get(e.u);
      const c = this.sends.filter(x => x.side === e.side && x.n < e.n && x.r >= e.r - this.R.keep && x.u !== e.u && (x.raw === undefined || e.raw === undefined || x.raw === e.raw) && (e.id === undefined || e.id === x.u)).filter(x => { const u = idx.get(x.u); if (u === undefined || me === undefined) return false; const row = rowOf(this.d, u, x.r); if (row < 0) return false; const w = tape.to({ q: roundIndex(this.d, x.r), row: row + 1, ended: false }); return heard(this.d, this.R, w, u, w.x[u] + this.d.map.width * w.y[u]).includes(me); });
      return c.length === 1 && this.complete ? { e: c[0], link: 'order', why: 'The only recorded squeak with this content that could be heard here.' } : { e: null, link: c.length ? 'ambiguous' : 'broken', why: c.length ? `${c.length} squeaks fit. The trace does not say which one it was.` : 'No recorded squeak fits.', options: c.slice(0, 6) };
    }
    if (e.t === 'sense') return { e: null, link: 'start', why: 'Seen with its own eyes. This is where the information starts.' };
    return { e: null, link: 'broken', why: 'The bot did not say where it got this from.' };
  }
  /** Follows a piece of information back to where it was first seen. Stops at the first place where the trace does not prove the next step. */
  chain(e: TraceEvent): Step[] {
    const o: Step[] = [{ e, link: 'start', why: '', age: 0, note: this.stale(e) }], seen = new Set([refKey(e)]); let cur = e;
    for (let i = 0; i < 50; i++) { const s = this.before(cur); if (s.link === 'start') { o[o.length - 1].why ||= s.why; break; } o.push({ ...s, age: s.e ? e.r - s.e.r : 0 }); if (!s.e) break; const k = refKey(s.e); if (seen.has(k)) { o.push({ e: null, link: 'broken', why: 'The sources point in a circle.', age: 0 }); break; } seen.add(k); cur = s.e; } return o;
  }
  /** a value that was remembered while the shared slot it came from already held something else */
  private stale(e: TraceEvent): string | undefined { let c: TraceEvent | undefined = e; for (let i = 0; c && i < 20; i++) { if (c.t === 'read' && c.ch === 'array' && c.i !== undefined) { const at = c, w = (this.writes.get(`${c.side}${c.i}`) ?? []).filter(x => x.n > at.n && x.n < e.n); const x = w.at(-1); return x && x.raw !== c.raw ? `Slot ${c.i} was overwritten by unit ${x.u} in round ${x.r}, before this was used.` : undefined; } c = c.src ? this.key.get(refKey(c.src)) : undefined; } return undefined; }
}
function rowOf(d: ReplayDoc, u: number, round: number): number { const q = roundIndex(d, round); for (let i = d.unitOff[u]; i < d.unitOff[u + 1]; i++) { const r = d.unitRows[i]; if (r >= d.roundRow[q] && r < d.roundRow[q + 1]) return r; } return -1; }
