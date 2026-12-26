import { CAT, E, KING, RAT, roundIndex, type ReplayDoc, type Rules } from './types';

/** Where a unit is in its life. `carried` and `flying` are separate, because a thrown rat belongs to nobody. */
export type Life = 'unborn' | 'alive' | 'carried' | 'flying' | 'dead';
/** The whole board at one moment: after a certain recorded turn, or after the end of a round. */
export class World {
  readonly n: number; readonly alive: Uint8Array; readonly x: Uint8Array; readonly y: Uint8Array; readonly dir: Uint8Array; readonly hp: Int16Array; readonly load: Int32Array; readonly kind: Uint8Array; readonly row: Int32Array;
  readonly carrier: Int32Array; readonly cargo: Int32Array; readonly fly: Uint8Array; readonly label: Int32Array; /** 1 = just let go: the engine writes down the tile only with the next turn of this rat */ readonly vague: Uint8Array; readonly dirt: Uint8Array; readonly cheese: Int32Array; readonly trap: Uint8Array;
  /** rows that have been applied: 0 = setup */
  at = 0; ended = -1;
  constructor(readonly d: ReplayDoc, from?: World) {
    const n = this.n = d.id.length, t = d.map.width * d.map.height;
    if (from) { this.alive = from.alive.slice(); this.x = from.x.slice(); this.y = from.y.slice(); this.dir = from.dir.slice(); this.hp = from.hp.slice(); this.load = from.load.slice(); this.kind = from.kind.slice(); this.row = from.row.slice(); this.carrier = from.carrier.slice(); this.cargo = from.cargo.slice(); this.fly = from.fly.slice(); this.label = from.label.slice(); this.vague = from.vague.slice(); this.dirt = from.dirt.slice(); this.cheese = from.cheese.slice(); this.trap = from.trap.slice(); this.at = from.at; this.ended = from.ended; return; }
    this.alive = new Uint8Array(n); this.x = new Uint8Array(n); this.y = new Uint8Array(n); this.dir = new Uint8Array(n); this.hp = new Int16Array(n); this.load = new Int32Array(n); this.kind = d.kind.slice(); this.row = new Int32Array(n).fill(-1); this.carrier = new Int32Array(n).fill(-1); this.cargo = new Int32Array(n).fill(-1); this.fly = new Uint8Array(n); this.label = new Int32Array(n).fill(-1); this.vague = new Uint8Array(n); this.dirt = d.map.dirt.slice(); this.cheese = new Int32Array(t); this.trap = new Uint8Array(t);
    for (let u = 0; u < n; u++) if (d.born[u] === 0) this.enter(u);
  }
  private enter(u: number) { const d = this.d; this.alive[u] = 1; this.x[u] = d.bx[u]; this.y[u] = d.by[u]; this.dir[u] = d.bdir[u]; this.hp[u] = -1; }
  life(u: number): Life { return this.alive[u] ? this.carrier[u] >= 0 ? 'carried' : this.fly[u] ? 'flying' : 'alive' : this.row[u] < 0 && this.d.gone[u] < 0 || this.d.goneRow[u] >= this.at && this.d.how[u] !== 3 ? 'unborn' : this.d.gone[u] >= 0 && this.d.goneRow[u] < this.at ? 'dead' : 'unborn'; }
  private release(u: number) { const c = this.carrier[u]; if (c >= 0 && this.cargo[c] === u) this.cargo[c] = -1; this.carrier[u] = -1; this.fly[u] = 0; }
  private die(u: number) { this.release(u); const c = this.cargo[u]; if (c >= 0) { this.carrier[c] = -1; this.cargo[u] = -1; this.vague[c] = 1; } this.alive[u] = 0; }
  /** applies the next recorded turn: first what was done, then the values the unit ended with */
  step() {
    const d = this.d, k = this.at, me = d.unit[k], end = d.rowEv[k + 1]; this.label[me] = -1; let freed = -1;
    for (let a = d.rowEv[k]; a < end; a++) {
      const p = d.ea[a], q = d.eb[a];
      switch (d.ev[a]) {
        case E.grab: if (this.carrier[p] >= 0 || this.fly[p]) { if (this.carrier[p] >= 0) this.vague[p] = 1; this.release(p); freed = p; } else { const by = p === me ? freed : me; if (by >= 0 && by !== p) { this.release(p); this.carrier[p] = by; this.cargo[by] = p; } } break;      // the same record means picked up and let go
        case E.throw: if (this.carrier[p] === me) { this.release(p); this.fly[p] = 1; } break;               // a throw that hits something at once is written down after the landing
        case E.placeDirt: this.dirt[p] = 1; break;
        case E.breakDirt: this.dirt[p] = 0; break;
        case E.pickup: this.cheese[p] = 0; break;
        case E.cheese: { const dropped = a + 1 < end && d.ev[a + 1] === E.die && this.x[d.ea[a + 1]] + this.y[d.ea[a + 1]] * d.map.width === p; this.cheese[p] = dropped ? this.cheese[p] + q : q; break; }       // what a dying rat drops is added, everything else is the new amount
        case E.placeTrap: if (q === 0 || q === 1) this.trap[p] = this.trap[p] & ~(3 << 2 * q) | (d.ec[a] ? 1 : 2) << 2 * q; break;
        case E.removeTrap: this.clearTrap(p, q); break;
        case E.trigger: this.spring(p, q); break;
        case E.upgrade: this.kind[me] = KING; break;
        case E.damage: this.hp[p] = Math.max(0, this.hp[p] - q); break;
        case E.spawn: this.enter(p); break;
        case E.die: this.die(p); break;
        case E.label: this.label[me] = p; break;
      }
    }
    if (!this.alive[me] && d.gone[me] < 0) this.enter(me);
    this.vague[me] = 0; this.x[me] = d.x[k]; this.y[me] = d.y[k]; this.dir[me] = d.dir[k]; this.hp[me] = Math.max(0, d.hp[k]); this.load[me] = d.load[k]; this.row[me] = k; const c = this.cargo[me]; if (c >= 0) { this.x[c] = d.x[k]; this.y[c] = d.y[k]; } this.at++;
  }
  /** Two teams can have a trap on the same tile. A rat sets off the rat trap of the other team, a cat sets off a cat trap. */
  private spring(tile: number, by: number) { const t = this.trap[tile]; if (by === 0 || by === 1) this.trap[tile] = t & ~(3 << 2 * (1 - by)); else this.trap[tile] = (t & 3) === 2 ? t & ~3 : (t >> 2 & 3) === 2 ? t & ~12 : 0; }
  private clearTrap(tile: number, side: number) { this.trap[tile] = side === 0 || side === 1 ? this.trap[tile] & ~(3 << 2 * side) : 0; }
  endRound(q: number) { const d = this.d; for (let i = d.diedOff[q]; i < d.diedOff[q + 1]; i++) this.die(d.died[i]); this.ended = q; }
  /** who stands on a tile; more than one when a rat is carried */
  on(tile: number, R: Rules): number[] { const W = this.d.map.width, o: number[] = [], tx = tile % W, ty = Math.floor(tile / W); for (let u = 0; u < this.n; u++) if (this.alive[u]) { const k = R.kinds[this.kind[u]], f = k?.from ?? 0, s = k?.size ?? 1; if (tx >= this.x[u] + f && tx < this.x[u] + f + s && ty >= this.y[u] + f && ty < this.y[u] + f + s) o.push(u); } return o.sort((a, b) => (this.carrier[a] >= 0 ? 1 : 0) - (this.carrier[b] >= 0 ? 1 : 0)); }
}

/** A moment: after `row` recorded turns. `ended` says that the round these belong to is over, deaths at its end included. */
export interface Moment { q: number; row: number; ended: boolean }
/** Finds any moment quickly: whole boards are kept every so many rounds, and the way from the nearest one is replayed. */
export class Tape {
  private keep: World[] = []; private cur: World; static readonly EVERY = 40;
  constructor(readonly d: ReplayDoc) { this.cur = new World(d); this.keep[0] = new World(d); }
  get end(): Moment { const q = this.d.rounds.length - 1; return { q, row: this.d.roundRow[q + 1], ended: true }; }
  static after(d: ReplayDoc, round: number): Moment { if (round < (d.rounds[0] ?? 1)) return { q: -1, row: 0, ended: true }; const q = roundIndex(d, round); return { q, row: d.roundRow[q + 1], ended: true }; }
  /** after the turn in this row; the last turn of a round is not yet the end of the round */
  static turn(d: ReplayDoc, row: number, q: number): Moment { return { q, row: row + 1, ended: false }; }
  /** The board at a moment. The result is reused by the next call; use `new World(d, w)` to keep it. */
  to(m: Moment): World {
    const d = this.d, i = Math.max(0, Math.min(this.keep.length - 1, Math.floor((m.q + (m.ended ? 1 : 0)) / Tape.EVERY))), w = this.cur;
    const back = w.at > m.row || w.at === m.row && w.ended >= m.q && !m.ended || w.ended > m.q, near = this.keep[i]; if (back || near.at > w.at + 4000) this.cur = new World(d, near);
    return this.run(this.cur, m);
  }
  private run(w: World, m: Moment): World {
    const d = this.d; let q = w.ended + 1;
    for (; q < m.q; q++) { const e = d.roundRow[q + 1]; while (w.at < e) w.step(); w.endRound(q); if ((q + 1) % Tape.EVERY === 0 && !this.keep[(q + 1) / Tape.EVERY]) this.keep[(q + 1) / Tape.EVERY] = new World(d, w); }
    while (w.at < m.row) w.step(); if (m.ended && m.q >= 0 && w.ended < m.q) { w.endRound(m.q); if ((m.q + 1) % Tape.EVERY === 0 && !this.keep[(m.q + 1) / Tape.EVERY]) this.keep[(m.q + 1) / Tape.EVERY] = new World(d, w); }
    return w;
  }
}
export const isKing = (k: number) => k === KING, isRat = (k: number) => k === RAT, isCat = (k: number) => k === CAT;
