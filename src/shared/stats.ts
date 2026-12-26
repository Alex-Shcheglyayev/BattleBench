import type { GameRow, Side } from './types';

/**
 * Pairing. A pair is one matchup (opponent build, map file, starting side, engine and rules) played by two of our builds.
 * It counts only when both games ended with an official result. Everything else is reported, never scored.
 */
export type PairKind = 'gained' | 'lost' | 'bothWon' | 'bothLost' | 'draw' | 'incomplete';
export interface Pair { key: string; opponent: string; opponentName: string; mapId: string; mapName: string; side: Side; baseline: GameRow | null; candidate: GameRow | null; kind: PairKind; complete: boolean; delta: number | null }
export interface Record3 { w: number; l: number; d: number; n: number }
export interface Comparison {
  planned: number; complete: number; incomplete: number;
  baseline: Record3; candidate: Record3;
  delta: number | null;                 // percentage points, over complete pairs
  equalMapDelta: number | null;         // mean over maps of the delta inside each map
  baselineRate: number | null; candidateRate: number | null;
  equalMapBaseline: number | null; equalMapCandidate: number | null;
  gained: number; lost: number; bothWon: number; bothLost: number; draws: number;
  distinctMaps: number; errors: number; pairs: Pair[]; unpaired: GameRow[]; uneven: string | null;
}

export const finished = (g: GameRow | null | undefined): g is GameRow => !!g && g.status === 'done' && g.outcome !== null;
const win = (g: GameRow) => g.outcome === 'win' ? 1 : 0;       // a draw is not a win; draws are listed on their own

export function record(rows: (GameRow | null)[]): Record3 {
  const r = { w: 0, l: 0, d: 0, n: 0 };
  for (const g of rows) if (finished(g)) { r.n++; if (g.outcome === 'win') r.w++; else if (g.outcome === 'loss') r.l++; else r.d++; }
  return r;
}

export function makePairs(rows: GameRow[], baseline: string, candidate: string): Pair[] {
  const m = new Map<string, { b: GameRow | null; c: GameRow | null }>();
  for (const g of rows) {
    const b = g.version === 'baseline' && g.subject === baseline, c = g.version === 'candidate' && g.subject === candidate;
    if (!b && !c) continue;
    const e = m.get(g.pairKey) ?? { b: null, c: null };
    if (b) e.b = g; else e.c = g;
    m.set(g.pairKey, e);
  }
  return [...m].map(([key, { b, c }]) => {
    const any = (b ?? c)!, complete = finished(b) && finished(c);
    let kind: PairKind = 'incomplete', delta: number | null = null;
    if (finished(b) && finished(c)) {
      delta = win(c) - win(b);
      kind = b.outcome === 'draw' || c.outcome === 'draw' ? 'draw' : delta > 0 ? 'gained' : delta < 0 ? 'lost' : win(b) ? 'bothWon' : 'bothLost';
    }
    return { key, opponent: any.opponent, opponentName: any.opponentName, mapId: any.mapId, mapName: any.mapName, side: any.side, baseline: b, candidate: c, kind, complete, delta };
  });
}

const mean = (x: number[]) => x.length ? x.reduce((a, b) => a + b, 0) / x.length : null;
const pp = (x: number | null) => x === null ? null : x * 100;

export function compare(rows: GameRow[], baseline: string, candidate: string): Comparison {
  const pairs = makePairs(rows, baseline, candidate), ok = pairs.filter(p => p.complete);
  const maps = groupBy(ok, p => p.mapId), count = (k: PairKind) => ok.filter(p => p.kind === k).length;
  const perMap = (f: (p: Pair) => number) => mean([...maps.values()].map(l => mean(l.map(f))!));
  const mine = rows.filter(g => g.version === 'baseline' && g.subject === baseline || g.version === 'candidate' && g.subject === candidate);
  const nb = mine.filter(g => g.version === 'baseline' && finished(g)).length, nc = mine.filter(g => g.version === 'candidate' && finished(g)).length;
  return {
    planned: pairs.length, complete: ok.length, incomplete: pairs.length - ok.length,
    baseline: record(ok.map(p => p.baseline)), candidate: record(ok.map(p => p.candidate)),
    delta: pp(mean(ok.map(p => p.delta!))), equalMapDelta: pp(perMap(p => p.delta!)),
    baselineRate: pp(mean(ok.map(p => win(p.baseline!)))), candidateRate: pp(mean(ok.map(p => win(p.candidate!)))),
    equalMapBaseline: pp(perMap(p => win(p.baseline!))), equalMapCandidate: pp(perMap(p => win(p.candidate!))),
    gained: count('gained'), lost: count('lost'), bothWon: count('bothWon'), bothLost: count('bothLost'), draws: count('draw'),
    distinctMaps: maps.size, errors: mine.filter(g => g.status === 'error' || g.status === 'timeout').length,
    pairs, unpaired: pairs.filter(p => !p.complete).flatMap(p => [p.baseline, p.candidate]).filter(finished),
    uneven: nb === nc ? null : `Baseline has ${nb} finished games, candidate ${nc}. Only matched pairs are scored.`,
  };
}

export function groupBy<T>(x: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const t of x) { const k = key(t), l = m.get(k); if (l) l.push(t); else m.set(k, [t]); }
  return m;
}

/** win rate of plain games, raw and with every map counting the same */
export function rates(rows: GameRow[]) {
  const ok = rows.filter(finished), r = record(ok), maps = groupBy(ok, g => g.mapId);
  return { ...r, rate: pp(mean(ok.map(win))), equalMapRate: pp(mean([...maps.values()].map(l => mean(l.map(win))!))), maps: maps.size };
}

export const MIN_BOOTSTRAP_MAPS = 8;
export interface Interval { low: number; high: number; maps: number; pairs: number; resamples: number; warning: string | null }
/**
 * Descriptive 95% interval for the paired delta. Whole maps are drawn with replacement and keep all their matchups,
 * because games on one map (other side, other opponent) are not independent of each other.
 */
export function bootstrap(pairs: Pair[], resamples = 4000, seed = 20260101): Interval | null {
  const maps = [...groupBy(pairs.filter(p => p.complete), p => p.mapId).values()].map(l => ({ sum: l.reduce((a, p) => a + p.delta!, 0), n: l.length }));
  if (maps.length < MIN_BOOTSTRAP_MAPS) return null;
  let s = seed >>> 0;
  const rnd = () => { s = s + 0x6d2b79f5 >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const out: number[] = [];
  for (let i = 0; i < resamples; i++) { let a = 0, n = 0; for (let k = 0; k < maps.length; k++) { const m = maps[Math.floor(rnd() * maps.length)]; a += m.sum; n += m.n; } out.push(100 * a / n); }
  out.sort((a, b) => a - b);
  const q = (p: number) => out[Math.min(out.length - 1, Math.max(0, Math.round(p * (out.length - 1))))];
  return { low: q(0.025), high: q(0.975), maps: maps.length, pairs: maps.reduce((a, m) => a + m.n, 0), resamples, warning: maps.length < 20 ? `Only ${maps.length} different maps. The interval is rough and says nothing about maps you did not play.` : null };
}
