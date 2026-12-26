import { E, KING, total, type ReplayDoc, type Rules } from './types';
import { World } from './world';
import { tracks, type Index } from './query';
import type { Flag } from './flags';

/** One sign in one game: seen from one side, with the round to look at. */
export interface Sign { id: string; round: number; unit: number; text: string }
export interface GameFacts { rounds: number; winner: 'A' | 'B' | null; signs: [Sign[], Sign[]] }
export interface SignDef { id: string; t: string; how: string; from: 'recorded' | 'rebuilt' | 'guess' }
/** what is looked for in every game, besides the patterns of the replay review */
export const SIGNS: SignDef[] = [
  { id: 'endRats', t: 'Last king killed by rats', how: 'In the 40 rounds before the last king died, most of its trouble was enemy bites.', from: 'rebuilt' },
  { id: 'endCat', t: 'Last king killed by a cat', how: 'In the 40 rounds before the last king died, cats hit it and rats bit it less often.', from: 'rebuilt' },
  { id: 'endHunger', t: 'Last king starved', how: 'The last king lost its health with almost no hits on it, while the team was out of cheese.', from: 'rebuilt' },
  { id: 'endPoints', t: 'Went the distance and lost on points', how: 'The game ran out of rounds with kings alive.', from: 'recorded' },
  { id: 'early', t: 'King bitten before round 100', how: 'First enemy bite on one of the kings.', from: 'recorded' },
  { id: 'noReach', t: 'Never bit the enemy king', how: 'No bite of this team ever hit an enemy king.', from: 'recorded' },
  { id: 'fewer50', t: 'Clearly fewer rats at round 50', how: 'At most 75% of the baby rats that the other team had.', from: 'rebuilt' },
  { id: 'fewer150', t: 'Clearly fewer rats at round 150', how: 'At most 75% of the baby rats that the other team had.', from: 'rebuilt' },
  { id: 'poor', t: 'Out of cheese for 25 rounds', how: 'Less than 10 cheese to spend at the end of 25 rounds in a row.', from: 'recorded' },
  { id: 'income', t: 'Brought home far less cheese', how: 'At the end the team had delivered less than half of what the other team had.', from: 'recorded' },
  { id: 'wipe', t: 'Lost 8 rats within 15 rounds', how: 'Rats used up to make a king are not counted.', from: 'recorded' },
  { id: 'crash', t: 'A rat died from an exception', how: 'The engine kills a robot whose code throws. This is a bug in the bot.', from: 'recorded' },
  { id: 'limit', t: 'Ran into the bytecode limit often', how: 'At least 20 turns used 97% of the limit or more. Such a turn may have been cut off.', from: 'recorded' }];

export function factsOf(d: ReplayDoc, R: Rules, ix: Index): GameFacts {
  const t = tracks(d, ix), Q = d.rounds.length, w = new World(d), out: [Sign[], Sign[]] = [[], []], put = (s: number, id: string, round: number, unit: number, text: string) => out[s].push({ id, round, unit, text });
  const bit: { r: number; u: number }[][] = [[], []], cat: { r: number; u: number }[][] = [[], []], full = [0, 0], full1 = [0, 0], fullU = [-1, -1], end: ({ u: number; r: number } | null)[] = [null, null], crash: ({ u: number; r: number } | null)[] = [null, null];
  for (let q = 0; q < Q; q++) {
    const r = d.rounds[q]; while (w.at < d.roundRow[q + 1]) {
      const k = w.at, u = d.unit[k], s = d.team[u]; for (let a = d.rowEv[k]; a < d.rowEv[k + 1]; a++) {
        const e = d.ev[a], p = d.ea[a]; if (e === E.attack && d.team[p] < 2 && w.kind[p] === KING) { if (s === 1 - d.team[p]) bit[d.team[p]].push({ r, u: p }); else if (s === 2) cat[d.team[p]].push({ r, u: p }); }
        else if (e === E.scratch || e === E.pounce) { const T = e === E.pounce ? d.eb[a] : p, x = T % d.map.width, y = Math.floor(T / d.map.width); for (let v = 0; v < w.n; v++) if (w.alive[v] && w.kind[v] === KING && d.team[v] < 2 && Math.abs(w.x[v] - x) <= 2 && Math.abs(w.y[v] - y) <= 2) cat[d.team[v]].push({ r, u: v }); }
        else if (e === E.die && d.team[p] < 2) { if (d.eb[a] === 1 && !crash[d.team[p]]) crash[d.team[p]] = { u: p, r }; if (w.kind[p] === KING) end[d.team[p]] = { u: p, r }; }
      }
      w.step(); if (s < 2 && d.bc[k] >= (R.kinds[w.kind[u]]?.bytecodes ?? 1e9) * .97) { if (!full[s]) { full1[s] = r; fullU[s] = u; } full[s]++; }
    }
    for (let i = d.diedOff[q]; i < d.diedOff[q + 1]; i++) { const u = d.died[i]; if (d.team[u] < 2 && w.kind[u] === KING) end[d.team[u]] = { u, r }; } w.endRound(q);
  }
  const at = (r: number) => { let q = -1; for (let i = 0; i < Q && d.rounds[i] <= r; i++) q = i; return q; }, last = d.rounds[Q - 1] ?? 0;
  for (const s of [0, 1]) {
    const lost = d.winner !== null && (d.winner === 'B' ? 1 : 0) !== s, gone = Q > 0 && t.kings[s][Q - 1] === 0, e = end[s];
    if (lost && gone && e) { const b = bit[s].filter(x => x.r > e.r - 40).length, c = cat[s].filter(x => x.r > e.r - 40).length; let hungry = 0; for (let q = Math.max(0, at(e.r) - 40); q <= at(e.r); q++) if (total(d, q, s, 'bank') < 10) hungry++; const k = c > b ? 'endCat' : b < 4 && hungry > 15 ? 'endHunger' : 'endRats'; put(s, k, Math.max(1, e.r - 15), e.u, `King ${d.id[e.u]} died in round ${e.r}. In the 40 rounds before: ${b} enemy bites, ${c} hits by cats, ${hungry} rounds without cheese.`); }
    if (lost && !gone && last >= d.maxRounds - 1) put(s, 'endPoints', last, -1, d.reason);
    if (bit[s][0] && bit[s][0].r < 100) put(s, 'early', bit[s][0].r, bit[s][0].u, `First bite in round ${bit[s][0].r}.`); if (!bit[1 - s].length) put(s, 'noReach', last, -1, 'No bite on an enemy king in the whole game.');
    for (const r of [50, 150]) { const q = at(r); if (last >= r && q >= 0 && t.rats[1 - s][q] >= 4 && t.rats[s][q] <= .75 * t.rats[1 - s][q]) put(s, 'fewer' + r, r, -1, `${t.rats[s][q]} rats against ${t.rats[1 - s][q]}.`); }
    let run = 0; for (let q = 0; q < Q; q++) { run = total(d, q, s, 'bank') < 10 ? run + 1 : 0; if (run === 25) { put(s, 'poor', d.rounds[q] - 24, -1, `From round ${d.rounds[q] - 24} on.`); break; } }
    if (Q) { const a = total(d, Q - 1, s, 'delivered'), b = total(d, Q - 1, 1 - s, 'delivered'); if (b >= 200 && a < b / 2) put(s, 'income', Math.round(last / 2), -1, `${a} cheese delivered against ${b}.`); }
    let sum = 0; for (let q = 0; q < Q; q++) { sum += t.lost[s][q]; if (q >= 15) sum -= t.lost[s][q - 15]; if (sum >= 8) { put(s, 'wipe', Math.max(1, d.rounds[q] - 15), -1, `${sum} rats died in rounds ${Math.max(1, d.rounds[q] - 14)} to ${d.rounds[q]}.`); break; } }
    if (crash[s]) put(s, 'crash', crash[s]!.r, crash[s]!.u, `Rat ${d.id[crash[s]!.u]} in round ${crash[s]!.r}.`); if (full[s] >= 20) put(s, 'limit', full1[s], fullU[s], `${full[s]} turns at the limit, the first in round ${full1[s]}.`);
  }
  return { rounds: d.total, winner: d.winner, signs: out };
}
/** patterns of the replay review as signs: the first time each of them shows up for a side */
export function flagSigns(f: Flag[], s: number): Sign[] { const o = new Map<string, Sign & { n: number }>(); for (const x of f) if (x.side === s) { const h = o.get(x.kind); if (h) h.n++; else o.set(x.kind, { id: 'f:' + x.kind, round: x.from, unit: x.unit, text: x.why, n: 1 }); } return [...o.values()].map(({ n, ...x }) => ({ ...x, text: n > 1 ? `${x.text} (${n} times in this game)` : x.text })); }
