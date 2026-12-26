import { CAT, DIR_NAMES, E, KING, RAT, roundOfRow, sees, total, type ReplayDoc, type Rules } from './types';
import { Tape, World, type Moment } from './world';

/** Where a fact comes from. Every number in the viewer carries one of these. */
export type Source = 'recorded' | 'trace' | 'rebuilt' | 'guess' | 'missing';
export const SOURCES: Record<Source, { t: string; how: string }> = {
  recorded: { t: 'Recorded', how: 'Written into the replay by the game engine.' }, trace: { t: 'Bot trace', how: 'Said by the bot itself, in a debug label or a trace. The engine did not check it.' },
  rebuilt: { t: 'Reconstructed', how: 'Worked out from recorded facts with the rules of the engine.' }, guess: { t: 'Heuristic', how: 'A pattern that this app looks for. It can be wrong.' }, missing: { t: 'Unavailable', how: 'Not in this file.' } };

/** For each unit: the actions of others (or itself) that name it. Built once for a replay. */
export class Index {
  readonly off: Uint32Array; readonly evs: Uint32Array; private static named = new Set<number>([E.feed, E.attack, E.grab, E.transfer, E.throw, E.damage, E.stun, E.spawn, E.die]);
  /** units that were used up to make a king, with the king */
  readonly merged: Int32Array;
  constructor(readonly d: ReplayDoc) {
    const n = d.id.length, c = new Uint32Array(n + 1), N = Index.named; for (let a = 0; a < d.ev.length; a++) if (N.has(d.ev[a])) c[d.ea[a] + 1]++; for (let i = 0; i < n; i++) c[i + 1] += c[i]; this.off = c; const f = c.slice(); this.evs = new Uint32Array(c[n]); for (let a = 0; a < d.ev.length; a++) if (N.has(d.ev[a])) this.evs[f[d.ea[a]]++] = a;
    this.merged = new Int32Array(n).fill(-1); for (let k = 0; k < d.unit.length; k++) { let up = false; for (let a = d.rowEv[k]; a < d.rowEv[k + 1]; a++) if (d.ev[a] === E.upgrade) up = true; if (up) for (let a = d.rowEv[k]; a < d.rowEv[k + 1] && d.ev[a] !== E.upgrade; a++) if (d.ev[a] === E.die && d.team[d.ea[a]] === d.team[d.unit[k]]) this.merged[d.ea[a]] = d.unit[k]; }
  }
  rowOf(a: number): number { const o = this.d.rowEv; let l = 0, h = o.length - 2; while (l < h) { const m = (l + h + 1) >> 1; if (o[m] <= a) l = m; else h = m - 1; } return l; }
}

export interface Tracks { rounds: Int32Array; rats: Int16Array[]; kings: Int16Array[]; kingHp: Int32Array[]; carried: Int32Array[]; born: Int16Array[]; lost: Int16Array[]; damage: Int32Array[]; attacks: Int16Array[]; grabs: Int16Array[]; throws: Int16Array[]; idle: Int16Array[]; pickups: Int32Array[] }
export const TRACKS: { id: keyof Tracks | 'bank' | 'delivered' | 'catDamage'; label: string; flow: boolean; from: Source; how: string }[] = [
  { id: 'bank', label: 'Cheese to spend', flow: false, from: 'recorded', how: 'Balance of the team at the end of the round.' }, { id: 'delivered', label: 'Cheese delivered so far', flow: false, from: 'recorded', how: 'Everything handed to rat kings since the start. It never goes down when cheese is spent.' }, { id: 'carried', label: 'Cheese on rats', flow: false, from: 'recorded', how: 'Sum of what living baby rats carry.' },
  { id: 'rats', label: 'Baby rats alive', flow: false, from: 'rebuilt', how: 'Counted from births and deaths. The engine keeps counting a rat that became a king, so its own number can be higher.' }, { id: 'kings', label: 'Rat kings alive', flow: false, from: 'recorded', how: 'Counted from the records, equal to the number the engine reports.' }, { id: 'kingHp', label: 'Health of the kings', flow: false, from: 'recorded', how: 'Sum over living kings after their last turn.' },
  { id: 'born', label: 'Births', flow: true, from: 'recorded', how: 'Rats built in the round.' }, { id: 'lost', label: 'Casualties', flow: true, from: 'recorded', how: 'Units that died in the round. Rats used up to make a king are not counted.' }, { id: 'damage', label: 'Health lost', flow: true, from: 'rebuilt', how: 'Drop of health between two turns of a unit, summed over the team. It includes hunger of kings, traps and cats.' }, { id: 'attacks', label: 'Bites made', flow: true, from: 'recorded', how: 'Bites that hit an enemy rat, king or cat.' }, { id: 'grabs', label: 'Enemies grabbed', flow: true, from: 'recorded', how: 'Enemy rats picked up.' }, { id: 'pickups', label: 'Cheese picked up', flow: true, from: 'rebuilt', how: 'Amount on the tile when it was picked up.' }, { id: 'idle', label: 'Ready, but did nothing', flow: true, from: 'rebuilt', how: 'Baby rat turns with movement and action ready that ended on the same tile, facing the same way, without a recorded action. A guard on its post counts too.' }, { id: 'catDamage', label: 'Damage to cats so far', flow: false, from: 'recorded', how: 'Total reported by the engine.' }];
/** one run through the whole game */
export function tracks(d: ReplayDoc, ix: Index): Tracks {
  const R = d.rounds.length, i16 = () => [new Int16Array(R), new Int16Array(R)], i32 = () => [new Int32Array(R), new Int32Array(R)], t: Tracks = { rounds: d.rounds, rats: i16(), kings: i16(), kingHp: i32(), carried: i32(), born: i16(), lost: i16(), damage: i32(), attacks: i16(), grabs: i16(), throws: i16(), idle: i16(), pickups: i32() }, w = new World(d);
  for (let q = 0; q < R; q++) {
    for (const end = d.roundRow[q + 1]; w.at < end;) {
      const k = w.at, me = d.unit[k], s = d.team[me], hp = w.hp[me], prev = w.row[me], pk = w.kind[me]; let acted = false;
      for (let a = d.rowEv[k]; a < d.rowEv[k + 1]; a++) { const e = d.ev[a], p = d.ea[a]; if (e === E.spawn && d.team[p] < 2) t.born[d.team[p]][q]++; else if (e === E.die && d.team[p] < 2 && ix.merged[p] < 0) t.lost[d.team[p]][q]++; if (s < 2) { if (e === E.attack) t.attacks[s][q]++; else if (e === E.grab && w.carrier[p] < 0 && p !== me && d.team[p] !== s) t.grabs[s][q]++; else if (e === E.throw) t.throws[s][q]++; else if (e === E.pickup) t.pickups[s][q] += w.cheese[p]; } if (e !== E.label && e !== E.dot && e !== E.line && e !== E.cheese) acted = true; }
      w.step(); if (s < 2) { if (hp >= 0 && w.hp[me] < hp) t.damage[s][q] += hp - w.hp[me]; if (pk === RAT && !acted && prev >= 0 && w.carrier[me] < 0 && !w.fly[me] && d.mc[prev] < 20 && d.ac[prev] < 20 && d.x[prev] === d.x[k] && d.y[prev] === d.y[k] && d.dir[prev] === d.dir[k]) t.idle[s][q]++; }
    }
    w.endRound(q); for (let i = d.diedOff[q]; i < d.diedOff[q + 1]; i++) { const u = d.died[i]; if (d.team[u] < 2) t.lost[d.team[u]][q]++; }
    for (let u = 0; u < w.n; u++) if (w.alive[u]) { const s = d.team[u]; if (s > 1) continue; if (w.kind[u] === KING) { t.kings[s][q]++; t.kingHp[s][q] += Math.max(0, w.hp[u]); } else if (w.kind[u] === RAT) { t.rats[s][q]++; t.carried[s][q] += w.load[u]; } }
  }
  return t;
}
export const trackValue = (d: ReplayDoc, t: Tracks, id: typeof TRACKS[number]['id'], s: number, q: number): number => id === 'bank' || id === 'delivered' || id === 'catDamage' ? total(d, q, s, id) : (t[id] as unknown as ArrayLike<number>[])[s][q];

export type Kind = 'life' | 'move' | 'fight' | 'cheese' | 'build' | 'carry' | 'message' | 'label' | 'idle';
export interface Entry { row: number; round: number; kind: Kind; text: string; tile: number; other: number; from: Source; big: boolean; delta?: string }
const xy = (d: ReplayDoc, t: number) => `${t % d.map.width}, ${Math.floor(t / d.map.width)}`;
/** everything one unit did and everything that was done to it, in the order of the file */
export function timeline(d: ReplayDoc, ix: Index, tape: Tape, u: number): Entry[] {
  const o: Entry[] = [], W = d.map.width, nm = (i: number) => i < 0 ? 'nobody' : d.kind[i] === CAT ? `cat ${d.id[i]}` : `${d.team[i] === d.team[u] ? '' : 'enemy '}${d.id[i]}`, push = (row: number, kind: Kind, text: string, x: Partial<Entry> = {}) => o.push({ row, round: row < 0 ? 0 : d.rounds[roundOfRow(d, row)], kind, text, tile: -1, other: -1, from: 'recorded', big: kind !== 'move' && kind !== 'label' && kind !== 'idle', ...x });
  push(d.bornRow[u], 'life', d.born[u] === 0 ? 'Placed on the map before the start' : d.parent[u] >= 0 ? `Built by king ${nm(d.parent[u])}` : 'First seen here', { tile: d.bx[u] + W * d.by[u], other: d.parent[u] });
  let prev = -1, label = -1; const mine: { a: number; row: number }[] = []; for (let i = ix.off[u]; i < ix.off[u + 1]; i++) { const a = ix.evs[i]; mine.push({ a, row: ix.rowOf(a) }); }
  for (const { a, row } of mine) {
    const e = d.ev[a], by = d.unit[row]; if (by === u && e !== E.grab && e !== E.damage && e !== E.stun && e !== E.die) continue;
    if (e === E.attack) push(row, 'fight', `Bitten by ${nm(by)}`, { other: by }); else if (e === E.transfer) push(row, 'cheese', `Got ${d.eb[a]} cheese from ${nm(by)}`, { other: by, delta: `+${d.eb[a]}` });
    else if (e === E.grab) { const w = tape.to(Tape.turn(d, row, roundOfRow(d, row))), c = w.carrier[u]; push(row, 'carry', c >= 0 ? `Picked up by ${nm(c)}` : 'Let go, landed, or got free', { other: c >= 0 ? c : by === u ? -1 : by, from: 'rebuilt' }); }
    else if (e === E.throw) push(row, 'carry', `Thrown by ${nm(by)} towards ${xy(d, d.eb[a])}`, { other: by, tile: d.eb[a] }); else if (e === E.damage) push(row, 'fight', `Hit the ground or somebody, ${d.eb[a]} damage`, { delta: `−${d.eb[a]} health` }); else if (e === E.stun) push(row, 'fight', `Stunned, ${d.eb[a]} added to its cooldowns`);
    else if (e === E.die) { const k = ix.merged[u]; push(row, 'life', k >= 0 ? `Used up to make king ${nm(k)}` : d.eb[a] === 1 ? 'Died after an exception in its code' : by === u ? 'Died in its own turn' : `Died in the turn of ${nm(by)}`, { other: k >= 0 ? k : by === u ? -1 : by }); }
  }
  for (let i = d.unitOff[u]; i < d.unitOff[u + 1]; i++) {
    const k = d.unitRows[i]; let acted = false;
    for (let a = d.rowEv[k]; a < d.rowEv[k + 1]; a++) {
      const e = d.ev[a], p = d.ea[a], q = d.eb[a]; if (e !== E.label && e !== E.dot && e !== E.line && e !== E.cheese) acted = true;
      if (e === E.attack) push(k, 'fight', `Bit ${nm(p)}`, { other: p }); else if (e === E.grab && p !== u) { const w = tape.to(Tape.turn(d, k, roundOfRow(d, k))); if (w.carrier[p] === u) push(k, 'carry', `Picked up ${nm(p)}`, { other: p, from: 'rebuilt' }); else push(k, 'carry', `Put down ${nm(p)}, or lost its grip`, { other: p, from: 'rebuilt' }); }
      else if (e === E.throw) push(k, 'carry', `Threw ${nm(p)} towards ${xy(d, q)}`, { other: p, tile: q }); else if (e === E.pickup) push(k, 'cheese', `Picked up cheese at ${xy(d, p)}`, { tile: p, delta: i > d.unitOff[u] ? diff(d.load[k] - d.load[d.unitRows[i - 1]]) : undefined }); else if (e === E.transfer && p !== u) push(k, 'cheese', `Gave ${q} cheese to ${nm(p)}`, { other: p, delta: `−${q}` });
      else if (e === E.breakDirt) push(k, 'build', `Dug away dirt at ${xy(d, p)}`, { tile: p }); else if (e === E.placeDirt) push(k, 'build', `Placed dirt at ${xy(d, p)}`, { tile: p }); else if (e === E.placeTrap) push(k, 'build', `Laid a ${d.ec[a] ? 'rat' : 'cat'} trap at ${xy(d, p)}`, { tile: p }); else if (e === E.removeTrap) push(k, 'build', `Took away a trap at ${xy(d, p)}`, { tile: p }); else if (e === E.trigger && d.x[k] + W * d.y[k] === p) push(k, 'fight', `Stepped into a trap at ${xy(d, p)}`, { tile: p });
      else if (e === E.upgrade) push(k, 'life', 'Became a rat king'); else if (e === E.squeak) push(k, 'message', 'Squeaked. The replay does not hold what it said.', { tile: p, big: false }); else if (e === E.spawn && d.parent[p] === u) push(k, 'build', `Built rat ${d.id[p]}`, { other: p }); else if (e === E.scratch) push(k, 'fight', `Scratched at ${xy(d, p)}`, { tile: p }); else if (e === E.pounce) push(k, 'fight', `Pounced from ${xy(d, p)} to ${xy(d, q)}`, { tile: q }); else if (e === E.collide) push(k, 'fight', `Something hit the wall at ${xy(d, p)}`, { tile: p });
      else if (e === E.label && p !== label) { label = p; push(k, 'label', d.strings[p], { from: 'trace' }); }
    }
    if (prev >= 0) {
      const dh = d.hp[k] - d.hp[prev], same = d.x[k] === d.x[prev] && d.y[k] === d.y[prev]; if (!same) push(k, 'move', `Moved to ${d.x[k]}, ${d.y[k]}`, { tile: d.x[k] + W * d.y[k] }); else if (d.dir[k] !== d.dir[prev]) push(k, 'move', `Turned ${DIR_NAMES[d.dir[k]]}`); else if (!acted && d.mc[prev] < 20 && d.ac[prev] < 20 && d.kind[u] === RAT) push(k, 'idle', 'Ready to move and act, but did neither', { from: 'rebuilt' });
      if (dh) push(k, 'fight', dh < 0 ? 'Lost health' : 'Gained health', { delta: `${diff(dh)}, now ${Math.max(0, d.hp[k])}`, big: dh <= -20 });
    }
    prev = k;
  }
  if (d.how[u] === 3) push(d.goneRow[u], 'life', 'Removed at the end of the round. The engine gives no cause.', { round: d.gone[u] });
  const end = (e: Entry) => e.kind === 'life' && /^(Died|Used|Removed)/.test(e.text) ? 1 : 0; return o.sort((a, b) => a.row - b.row || end(a) - end(b));
}
const diff = (n: number) => n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0';

/** Units a unit could sense at this moment, by the engine's own rule. Thrown rats cannot be sensed. */
export function visible(d: ReplayDoc, R: Rules, w: World, u: number): number[] { const o: number[] = []; for (let v = 0; v < w.n; v++) if (v !== u && w.alive[v] && !w.fly[v] && w.carrier[v] < 0 && seesUnit(R, w, u, v)) o.push(v); return o; }
function seesUnit(R: Rules, w: World, u: number, v: number): boolean { const k = R.kinds[w.kind[v]], f = k?.from ?? 0, s = k?.size ?? 1; for (let i = 0; i < s; i++) for (let j = 0; j < s; j++) if (sees(R, w.kind[u], w.x[u], w.y[u], w.dir[u], w.x[v] + f + i, w.y[v] + f + j)) return true; return false; }
export function sightTiles(d: ReplayDoc, R: Rules, w: World, us: number[]): Uint8Array { const W = d.map.width, H = d.map.height, o = new Uint8Array(W * H); for (const u of us) { const r = Math.ceil(Math.sqrt(R.kinds[w.kind[u]]?.sight ?? 0)) + 1; for (let y = Math.max(0, w.y[u] - r); y <= Math.min(H - 1, w.y[u] + r); y++) for (let x = Math.max(0, w.x[u] - r); x <= Math.min(W - 1, w.x[u] + r); x++) if (!o[x + W * y] && sees(R, w.kind[u], w.x[u], w.y[u], w.dir[u], x, y)) o[x + W * y] = 1; } return o; }
export interface Seen { unit: number; x: number; y: number; round: number; by: number }
/**
 * Where enemies and cats were last in view, using nothing that happened after the moment. For one unit this looks at the end of each of its turns, for a team at the turn of
 * every member. A unit that turned or moved within its turn may have seen more, and being in view does not mean that the bot looked.
 */
export function lastSeen(d: ReplayDoc, R: Rules, m: Moment, who: { unit?: number; team?: number }): Seen[] {
  const w = new World(d), at = new Map<number, Seen>(), team = who.unit !== undefined ? d.team[who.unit] : who.team!, foes: number[] = []; for (let v = 0; v < w.n; v++) if (d.team[v] !== team) foes.push(v);
  for (let q = 0; q <= m.q; q++) { const end = q === m.q ? m.row : d.roundRow[q + 1]; while (w.at < end) { const u = d.unit[w.at]; w.step(); if (who.unit !== undefined ? u !== who.unit : d.team[u] !== team) continue; for (const v of foes) if (w.alive[v] && !w.fly[v] && w.carrier[v] < 0 && Math.abs(w.x[v] - w.x[u]) < 9 && Math.abs(w.y[v] - w.y[u]) < 9 && seesUnit(R, w, u, v)) at.set(v, { unit: v, x: w.x[v], y: w.y[v], round: d.rounds[q], by: u }); } if (q < m.q || m.ended) w.endRound(q); }
  return [...at.values()].sort((a, b) => b.round - a.round);
}
/** who the engine gave a squeak to: teammates and cats that stood within hearing range in that moment */
export function heard(d: ReplayDoc, R: Rules, w: World, by: number, tile: number): number[] { const W = d.map.width, sx = tile % W, sy = Math.floor(tile / W), o: number[] = []; for (let v = 0; v < w.n; v++) { if (v === by || !w.alive[v] || w.fly[v] || w.carrier[v] >= 0 || d.team[v] !== d.team[by] && w.kind[v] !== CAT) continue; const k = R.kinds[w.kind[v]]; let in_ = false; for (let i = 0; i < k.size && !in_; i++) for (let j = 0; j < k.size; j++) { const dx = w.x[v] + k.from + i - sx, dy = w.y[v] + k.from + j - sy; if (dx * dx + dy * dy <= R.hear) { in_ = true; break; } } if (in_) o.push(v); } return o; }

/** the first recorded difference between two games on the same map, or null when they are the same to the end of the shorter one */
export function divergence(a: ReplayDoc, b: ReplayDoc): { round: number; row: number; what: string } | null {
  const n = Math.min(a.unit.length, b.unit.length), ev = (d: ReplayDoc, e: number, p: number) => [E.feed, E.attack, E.grab, E.transfer, E.throw, E.damage, E.stun, E.spawn, E.die].includes(e as 1) ? d.id[p] : p, quiet = (e: number) => e === E.label || e === E.dot || e === E.line;
  for (let k = 0; k < n; k++) {
    const at = (what: string) => ({ round: a.rounds[roundOfRow(a, k)], row: k, what }), ia = a.id[a.unit[k]], ib = b.id[b.unit[k]]; if (ia !== ib) return at(`unit ${ia} has the turn in one game, unit ${ib} in the other`);
    let i = a.rowEv[k], j = b.rowEv[k]; for (;;) { while (i < a.rowEv[k + 1] && quiet(a.ev[i])) i++; while (j < b.rowEv[k + 1] && quiet(b.ev[j])) j++; const x = i < a.rowEv[k + 1], y = j < b.rowEv[k + 1]; if (!x && !y) break; if (x !== y || a.ev[i] !== b.ev[j] || ev(a, a.ev[i], a.ea[i]) !== ev(b, b.ev[j], b.ea[j]) || a.eb[i] !== b.eb[j]) return at(`unit ${ia} does something different`); i++; j++; }
    if (a.x[k] !== b.x[k] || a.y[k] !== b.y[k]) return at(`unit ${ia} goes to ${a.x[k]}, ${a.y[k]} in one game and to ${b.x[k]}, ${b.y[k]} in the other`); if (a.dir[k] !== b.dir[k]) return at(`unit ${ia} faces another way`); if (a.hp[k] !== b.hp[k] || a.load[k] !== b.load[k]) return at(`unit ${ia} has another health or load`); if (a.mc[k] !== b.mc[k] || a.ac[k] !== b.ac[k] || a.tc[k] !== b.tc[k]) return at(`unit ${ia} has other cooldowns`);
  }
  return a.unit.length === b.unit.length ? null : { round: Math.min(a.total, b.total), row: n, what: 'one game ends here' };
}
