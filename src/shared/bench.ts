import type { DebugStatus, MapEntry, Purpose, Side } from './types';

/**
 * Benchmarks. A suite is a frozen list of maps, opponents (exact builds) and sides. A build is scored on the whole list or not at all,
 * and two builds are compared only on the games that both of them played. Method 1; a change to any formula needs a new number.
 */
export const METHOD = 1;
export type SuiteSize = 'quick' | 'standard' | 'extended' | 'broad' | 'custom';
export const SIZES: Record<Exclude<SuiteSize, 'custom'>, { t: string; maps: number; opponents: number; how: string }> = {
  quick: { t: 'Quick check', maps: 5, opponents: 5, how: 'Exploring only. Five maps cannot say which build is better.' },
  standard: { t: 'Standard', maps: 10, opponents: 5, how: 'Good while you tune. Still too few maps for a firm verdict.' },
  extended: { t: 'Extended', maps: 20, opponents: 5, how: 'Enough maps for a verdict, if the difference is large enough.' },
  broad: { t: 'Broad', maps: 50, opponents: 2, how: 'Many maps, but only two opponents. It says little about other ways of playing.' } };
export interface Policy { margin: number; minMaps: number; minInformative: number; minStratum: number; resamples: number }
export const POLICY: Policy = { margin: 2, minMaps: 20, minInformative: 5, minStratum: 2, resamples: 10000 };
export interface SuiteMap { id: string; name: string; width: number; height: number; stratum: string }
export interface SuiteOpponent { snapshot: string; name: string; package: string; hash: string; debug: DebugStatus }
/** everything that defines a suite. It is written once and never changed. */
export interface Manifest {
  format: 1; method: number; season: string; engine: string; engineVersion: string; runner: string; purpose: Purpose; size: SuiteSize;
  maps: SuiteMap[]; opponents: SuiteOpponent[]; sides: Side[]; seeds: 'one, fixed by the map file'; weighting: 'sides, then opponents, then maps, all equal'; score: 'win 1, draw 0.5, loss 0'; selectionSeed: string; excludedMaps: { name: string; why: string }[]; policy: Policy;
  /** set before the first game: the one comparison that may count as a confirmation */
  plan: { baseline: string; baselineName: string; candidate: string; candidateName: string } | null; clonedFrom: string | null;
}
export interface Suite { id: string; name: string; createdAt: number; hidden: boolean; opened: number; manifest: Manifest }
export interface Cell { o: string; m: string; s: Side; out: 'w' | 'l' | 'd'; rounds: number; reason: string; job: string; exp: string; at: number; replay: boolean }
export interface Build { snapshot: string; botId: string | null; name: string; package: string; hash: string; debug: DebugStatus; owner: 'mine' | 'reference' | null; family: string | null; notes: string; parent: string | null; parentName: string | null; current: boolean; available: boolean; createdAt: number; lastRun: number | null; cells: Cell[]; out: { why: string; n: number }[]; conflicts: { o: string; m: string; s: Side }[] }
export const cellKey = (o: string, m: string, s: Side) => `${o}|${m}|${s}`;
const pts = (c: Cell) => c.out === 'w' ? 1 : c.out === 'd' ? .5 : 0, mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

/** the scale of the familiar chess numbers, for one fixed field. 50% is 1500. */
export const rating = (s: number) => { const q = Math.min(.995, Math.max(.005, s)); return { r: 1500 + 400 * Math.log10(q / (1 - q)), clipped: s > .995 ? 'high' as const : s < .005 ? 'low' as const : null }; };

export interface Score { score: number | null; provisional: number | null; have: number; total: number; complete: boolean; maps: number; w: number; l: number; d: number; sideA: number | null; sideB: number | null; perMap: Map<string, number>; perOpponent: Map<string, number>; missing: string[] }
export function score(m: Manifest, cells: Cell[]): Score {
  const by = new Map(cells.map(c => [cellKey(c.o, c.m, c.s), c])), perMap = new Map<string, number>(), opp = new Map<string, number[]>(), missing: string[] = [], rec = { w: 0, l: 0, d: 0 }, side: Record<Side, number[]> = { A: [], B: [] }; let have = 0;
  for (const x of m.maps) { const l: number[] = []; for (const o of m.opponents) { const g = m.sides.map(s => by.get(cellKey(o.snapshot, x.id, s))); g.forEach((c, i) => { if (!c) { missing.push(cellKey(o.snapshot, x.id, m.sides[i])); return; } have++; rec[c.out]++; side[c.s].push(pts(c)); }); if (g.every(c => !!c)) { const v = mean(g.map(c => pts(c!))); l.push(v); opp.set(o.snapshot, [...(opp.get(o.snapshot) ?? []), v]); } } if (l.length) perMap.set(x.id, mean(l)); }
  const total = m.maps.length * m.opponents.length * m.sides.length, complete = have === total && total > 0, s = perMap.size ? mean([...perMap.values()]) : null; return { score: complete ? s : null, provisional: complete ? null : s, have, total, complete, maps: perMap.size, ...rec, sideA: side.A.length ? mean(side.A) : null, sideB: side.B.length ? mean(side.B) : null, perMap, perOpponent: new Map([...opp].map(([k, v]) => [k, mean(v)])), missing };
}

export type Label = 'improved' | 'regressed' | 'within' | 'inconclusive' | 'insufficient' | 'same';
export const LABELS: Record<Label, { t: string; how: string }> = {
  improved: { t: 'Improved', how: 'The whole interval lies above +2 points, on enough different maps.' }, regressed: { t: 'Regressed', how: 'The whole interval lies below −2 points, on enough different maps.' }, within: { t: 'Within tolerance', how: 'The whole interval lies between −2 and +2 points. In practice the same.' },
  inconclusive: { t: 'Inconclusive', how: 'The interval is too wide to say which way it goes.' }, insufficient: { t: 'Insufficient evidence', how: 'A condition for a verdict is not met.' }, same: { t: 'No observed difference', how: 'Every matched game had the same result.' } };
export interface Change { o: string; m: string; s: Side; from: Cell; to: Cell; d: number }
export interface Verdict { baseline: string; candidate: string; label: Label; why: string[]; delta: number | null; low: number | null; high: number | null; rating: number | null; gained: number; lost: number; bothWon: number; bothLost: number; draws: number; pairs: number; total: number; blocks: number; maps: number; informative: number; perMap: { m: string; d: number }[]; without: { o: string; d: number | null }[]; changes: Change[]; complete: boolean; confirmed: boolean; notes: string[] }

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const random = (seed: number) => { let s = seed >>> 0; return () => { s = s + 0x6d2b79f5 >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };

/** Baseline and candidate on exactly the same games: same opponent build, map and starting side. */
export function verdict(m: Manifest, suite: string, base: { snapshot: string; cells: Cell[] }, cand: { snapshot: string; cells: Cell[] }, o: { opened?: number } = {}): Verdict {
  const A = new Map(base.cells.map(c => [cellKey(c.o, c.m, c.s), c])), B = new Map(cand.cells.map(c => [cellKey(c.o, c.m, c.s), c])), changes: Change[] = [], n = { gained: 0, lost: 0, bothWon: 0, bothLost: 0, draws: 0 }; let pairs = 0, blocks = 0; const sum = { a: [] as number[], b: [] as number[] };
  const diffs = (skip: string | null, count: boolean) => { const per: { m: string; d: number; stratum: string }[] = []; for (const x of m.maps) { const l: number[] = [], la: number[] = [], lb: number[] = []; for (const op of m.opponents) { if (op.snapshot === skip) continue; const g = m.sides.map(s => { const k = cellKey(op.snapshot, x.id, s), a = A.get(k), b = B.get(k); return a && b ? { a, b, s } : null; }); if (count) for (const p of g) if (p) { pairs++; const d = pts(p.b) - pts(p.a); if (p.a.out === 'd' || p.b.out === 'd') n.draws++; else if (d > 0) n.gained++; else if (d < 0) n.lost++; else if (p.a.out === 'w') n.bothWon++; else n.bothLost++; if (d) changes.push({ o: op.snapshot, m: x.id, s: p.s, from: p.a, to: p.b, d }); } if (g.every(p => !!p)) { if (count) blocks++; const a = mean(g.map(p => pts(p!.a))), b = mean(g.map(p => pts(p!.b))); l.push(b - a); la.push(a); lb.push(b); } } if (l.length) { per.push({ m: x.id, d: mean(l), stratum: x.stratum }); if (count) { sum.a.push(mean(la)); sum.b.push(mean(lb)); } } } return per; };
  const per = diffs(null, true), total = m.maps.length * m.opponents.length * m.sides.length, complete = pairs === total, P = m.policy, delta = per.length ? 100 * mean(per.map(p => p.d)) : null, informative = per.filter(p => Math.abs(p.d) > 1e-12).length, strata = [...new Set(m.maps.map(x => x.stratum))].map(s => ({ s, l: per.filter(p => p.stratum === s).map(p => p.d) })).filter(x => x.l.length);
  let low: number | null = null, high: number | null = null; if (per.length > 1) { const rnd = random(hash([suite, base.snapshot, cand.snapshot, m.method].join('|'))), out = new Float64Array(P.resamples), N = per.length; for (let i = 0; i < P.resamples; i++) { let t = 0; for (const x of strata) for (let k = 0; k < x.l.length; k++) t += x.l[Math.floor(rnd() * x.l.length)]; out[i] = 100 * t / N; } out.sort(); const q = (p: number) => { const z = p * (out.length - 1), f = Math.floor(z); return out[f] + (z - f) * (out[Math.min(out.length - 1, f + 1)] - out[f]); }; low = q(.025); high = q(.975); }
  const why: string[] = []; if (!complete) why.push(`${total - pairs} of ${total} matched games are missing.`); if (per.length < P.minMaps) why.push(`${per.length} different maps. A verdict needs ${P.minMaps}.`); if (informative < P.minInformative) why.push(`Only ${informative} ${informative === 1 ? 'map shows' : 'maps show'} any difference. A verdict needs ${P.minInformative}.`); const tiny = strata.filter(x => x.l.length < P.minStratum); if (tiny.length) why.push(`Too few maps of the group ${tiny.map(x => x.s).join(', ')}.`); if (low !== null && high !== null && high - low < 1e-9) why.push('The interval has no width.');
  const same = pairs > 0 && complete && !changes.length, label: Label = same ? 'same' : why.length || low === null || high === null ? 'insufficient' : low > P.margin ? 'improved' : high < -P.margin ? 'regressed' : low >= -P.margin && high <= P.margin ? 'within' : 'inconclusive';
  const planned = m.plan?.baseline === base.snapshot && m.plan.candidate === cand.snapshot, confirmed = m.purpose === 'holdout' && planned && complete, notes: string[] = []; if (m.purpose !== 'holdout') notes.push('Exploratory: these maps are used for tuning.'); else if (!planned) notes.push('Exploratory: this comparison was not fixed before the games.'); else if (!complete) notes.push('An early look. Wait for all games.'); if (m.purpose === 'holdout' && (o.opened ?? 0) > 1) notes.push('This holdout has been looked at before. A new decision needs fresh maps.');
  return { baseline: base.snapshot, candidate: cand.snapshot, label, why: same ? [] : why, delta, low, high, rating: sum.a.length ? rating(mean(sum.b)).r - rating(mean(sum.a)).r : null, ...n, pairs, total, blocks, maps: per.length, informative, perMap: per.map(p => ({ m: p.m, d: 100 * p.d })).sort((a, b) => a.d - b.d), without: m.opponents.length > 1 ? m.opponents.map(op => { const l = diffs(op.snapshot, false); return { o: op.snapshot, d: l.length ? 100 * mean(l.map(p => p.d)) : null }; }) : [], changes, complete, confirmed, notes };
}

export interface Standing { build: Build; score: Score; rating: number | null; clipped: 'high' | 'low' | null; rank: number | null; tied: boolean; parent: Verdict | null; champion: Verdict | null }
/** Complete, ordinary builds are ranked by their exact score. Debug builds and unfinished schedules are listed, but have no rank. */
export function standings(m: Manifest, suite: string, builds: Build[], champion: string | null, opened = 0): Standing[] {
  const by = new Map(builds.map(b => [b.snapshot, b])), rows = builds.map((b): Standing => { const s = score(m, b.cells), r = s.score === null ? null : rating(s.score), vs = (i: string | null) => { const x = i && i !== b.snapshot ? by.get(i) : null; return x && x.cells.length && b.cells.length ? verdict(m, suite, x, b, { opened }) : null; }; return { build: b, score: s, rating: r?.r ?? null, clipped: r?.clipped ?? null, rank: null, tied: false, parent: vs(b.parent), champion: vs(champion) }; });
  const key = (x: Standing) => x.build.debug === 'debug' || x.score.score === null ? 3 : 0, near = (a: Standing, b: Standing) => Math.abs(a.score.score! - b.score.score!) < 1e-9; rows.sort((a, b) => key(a) - key(b) || (key(a) === 0 && !near(a, b) ? b.score.score! - a.score.score! : 0) || (b.score.have / b.score.total || 0) - (a.score.have / a.score.total || 0) || a.build.name.localeCompare(b.build.name, undefined, { numeric: true }) || a.build.snapshot.localeCompare(b.build.snapshot));
  const ranked = rows.filter(x => key(x) === 0); ranked.forEach((x, i) => { x.rank = i && near(ranked[i - 1], x) ? ranked[i - 1].rank : i + 1; }); for (const x of ranked) x.tied = ranked.some(y => y !== x && y.rank === x.rank); return rows;
}

// ---- choosing maps
/** small, medium and large, by thirds of the maps that can be used */
export function strata(maps: MapEntry[]): Map<string, string> { const l = [...maps].sort((a, b) => a.width * a.height - b.width * b.height || a.id.localeCompare(b.id)), o = new Map<string, string>(); if (!l.length) return o; const size = (m: MapEntry) => m.width * m.height, cut = [size(l[Math.floor(l.length / 3)] ?? l[0]), size(l[Math.floor(2 * l.length / 3)] ?? l[0])]; for (const m of l) o.set(m.id, size(m) < cut[0] ? 'small' : size(m) < cut[1] ? 'medium' : 'large'); return o; }
/** The same seed gives the same maps in the same order, whatever order the list has. A larger number keeps every map of a smaller one. */
export function sampleMaps(maps: MapEntry[], n: number, seed: string): MapEntry[] {
  const g = strata(maps), names = ['small', 'medium', 'large'], pool = names.map(s => maps.filter(m => g.get(m.id) === s).sort((a, b) => hash(seed + a.id) - hash(seed + b.id) || a.id.localeCompare(b.id))), out: MapEntry[] = [], at = [0, 0, 0]; while (out.length < Math.min(n, maps.length)) { let k = -1, best = Infinity; pool.forEach((p, i) => { if (at[i] < p.length && (at[i] + .5) / p.length < best) { best = (at[i] + .5) / p.length; k = i; } }); out.push(pool[k][at[k]++]); } return out;
}
/** what is different between two suites, in words */
export function suiteDiff(a: Manifest, b: Manifest): string[] { const o: string[] = [], set = (x: string[], y: string[], what: string) => { const p = y.filter(i => !x.includes(i)), q = x.filter(i => !y.includes(i)); if (p.length) o.push(`${what} added: ${p.join(', ')}`); if (q.length) o.push(`${what} removed: ${q.join(', ')}`); }; if (a.engineVersion !== b.engineVersion || a.engine !== b.engine) o.push(`Engine or Java: ${a.engineVersion}, now ${b.engineVersion}${a.engineVersion === b.engineVersion ? ' (another build or Java version)' : ''}`); if (a.purpose !== b.purpose) o.push(`Purpose: ${a.purpose}, now ${b.purpose}`); if (a.sides.join() !== b.sides.join()) o.push(`Sides: ${a.sides.join(' and ')}, now ${b.sides.join(' and ')}`); set(a.maps.map(m => m.name), b.maps.map(m => m.name), 'Maps'); const n = (m: Manifest) => m.opponents.map(x => `${x.name} (${x.hash.slice(0, 7)})`); set(n(a), n(b), 'Opponents'); if (JSON.stringify(a.policy) !== JSON.stringify(b.policy)) o.push('Rules for a verdict'); if (a.method !== b.method) o.push('Scoring method'); return o; }
