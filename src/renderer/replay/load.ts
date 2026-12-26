import { useEffect, useState } from 'react';
import type { OpenReplay, ReplayRef } from '../../shared/types';
import { BC26, type ReplayDoc, type Rules } from '../../shared/replay/types';
import { Tape, type Moment } from '../../shared/replay/world';
import { Index, tracks, type Tracks } from '../../shared/replay/query';
import { TraceIndex } from '../../shared/replay/trace';
import { call } from '../store';

/** An opened game with everything that is worked out from it on demand. */
export class Game {
  readonly d: ReplayDoc; readonly R: Rules = BC26; /** the board on screen */ readonly tape: Tape; /** another one for searching, so that a search never moves the board on screen */ readonly scan: Tape; /** the round before, for smooth movement */ readonly back: Tape; readonly ix: Index; readonly ti: TraceIndex | null; readonly byId = new Map<number, number>(); private t: Tracks | null = null;
  constructor(readonly o: OpenReplay) { this.d = o.doc; this.tape = new Tape(o.doc); this.scan = new Tape(o.doc); this.back = new Tape(o.doc); this.ix = new Index(o.doc); this.ti = o.trace ? new TraceIndex(o.trace, o.doc, this.R) : null; o.doc.id.forEach((id, i) => this.byId.set(id, i)); }
  get tracks(): Tracks { return this.t ??= tracks(this.d, this.ix); }
  /** rounds of the file, counted from its first to its last */
  get first() { return this.d.rounds[0] ?? 0; } get last() { return this.d.rounds.at(-1) ?? 0; }
  side(u: number) { return this.d.team[u]; }
  /** name of the bot that plays this side; the letter is added when both sides are the same bot */
  bot(t: number): string { if (t > 1) return 'cats'; const n = (i: number) => this.o.names[i as 0] || this.d.teams[i].package; return n(0) === n(1) ? `${n(t)} (${t ? 'B' : 'A'})` : n(t); }
  /** short code of this exact game, shown on the stamp */
  get code() { return this.d.digest.slice(0, 6); }
  name(u: number): string { return u < 0 ? 'nobody' : `${this.R.kinds[this.d.kind[u]]?.name ?? 'Unit'} ${this.d.id[u]}`; }
}
export const keyOf = (r: ReplayRef) => r.job ?? r.import!;
const recent = new Map<string, Promise<Game>>();
export function forget(r: ReplayRef) { recent.delete(keyOf(r)); }
export function openGame(r: ReplayRef): Promise<Game> {
  const k = keyOf(r), have = recent.get(k); if (have) { recent.delete(k); recent.set(k, have); return have; }
  const p = call('openReplay', r).then(o => new Game(o)); recent.set(k, p); p.catch(() => recent.delete(k)); while (recent.size > 4) recent.delete(recent.keys().next().value!); return p;
}
export function useGame(r: ReplayRef | null, again = 0): { g: Game | null; error: string; busy: boolean } {
  const k = r && keyOf(r), [s, set] = useState<{ k: string | null; g: Game | null; error: string }>({ k: null, g: null, error: '' });
  useEffect(() => { if (!r) return; let on = true; openGame(r).then(g => on && set({ k, g, error: '' }), e => on && set({ k, g: null, error: String(e?.message ?? e) })); return () => { on = false; }; }, [k, again]);
  return { g: s.k === k ? s.g : null, error: s.k === k ? s.error : '', busy: s.k !== k };
}
/** the moment after a whole engine round, kept inside the file */
export const at = (g: Game, round: number): Moment => Tape.after(g.d, Math.max(g.first - 1, Math.min(g.last, Math.round(round))));
export const roundOf = (g: Game, m: Moment) => m.q < 0 ? g.first - 1 : g.d.rounds[m.q];
/** remembers where somebody was in a game */
export function savedMoment(g: Game): number | null { try { const l = JSON.parse(localStorage.getItem('bb.pos') ?? '{}'); const n = l[g.d.digest.slice(0, 16)]; return typeof n === 'number' ? n : null; } catch { return null; } }
export function saveMoment(g: Game, round: number) { try { const l = JSON.parse(localStorage.getItem('bb.pos') ?? '{}'), k = g.d.digest.slice(0, 16); delete l[k]; l[k] = round; const e = Object.entries(l); localStorage.setItem('bb.pos', JSON.stringify(Object.fromEntries(e.slice(-60)))); } catch { /* only comfort */ } }
