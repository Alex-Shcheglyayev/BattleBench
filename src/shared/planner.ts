import type { PlanInput, PlannedJob, RunOrder, Side } from './types';

/** How many games and matched pairs a plan has. Kept next to buildJobs so that the tests can hold one against the other. */
export function countPlan(p: Pick<PlanInput, 'mode' | 'baselines' | 'candidates' | 'opponents' | 'maps' | 'sides' | 'only' | 'stages'>) {
  if (p.only) { const cells = cellsOf(p); return { games: cells * (p.mode === 'compare' ? p.baselines.length + p.candidates.length : p.candidates.length), pairs: p.mode === 'compare' ? cells * p.baselines.length * p.candidates.length : 0 }; }
  const m = p.maps.length, s = p.sides.length, o = p.opponents.length;
  if (p.mode === 'roundrobin') { const n = p.candidates.length; return { games: n * (n - 1) / 2 * m * s, pairs: 0 }; }
  if (p.mode === 'compare') return { games: (p.baselines.length + p.candidates.length) * o * m * s, pairs: p.baselines.length * p.candidates.length * o * m * s };
  if (p.mode === 'parity') return { games: 2 * p.candidates.length * o * m * s, pairs: 0 };
  return { games: p.candidates.length * o * m * s * (p.mode === 'calibration' ? (p.stages ?? [1]).length : 1), pairs: 0 };
}
function cellsOf(p: Pick<PlanInput, 'only' | 'opponents' | 'maps' | 'sides'>) { const only = new Set(p.only); let n = 0; for (const o of p.opponents) for (const m of p.maps) for (const s of p.sides) if (only.has(`${o}|${m}|${s}`)) n++; return n; }

/** One entry per game. The two versions of a pair stay next to each other, so a pause leaves few half pairs behind. */
export function buildJobs(p: PlanInput): PlannedJob[] {
  type Cell = { opponent: string; mapId: string; side: Side; jobs: Omit<PlannedJob, 'seq' | 'stage'>[] };
  const cells: Cell[] = [];
  const job = (subject: string, opponent: string, version: PlannedJob['version'], mapId: string, side: Side) => ({
    subject, opponent, version, mapId, side,
    a: side === 'A' ? subject : opponent, b: side === 'A' ? opponent : subject,
    pairKey: `${opponent}|${mapId}|${side}`,
  });
  if (p.mode === 'roundrobin') {
    for (const mapId of p.maps) for (let i = 0; i < p.candidates.length; i++) for (let j = i + 1; j < p.candidates.length; j++) for (const side of p.sides)
      cells.push({ opponent: p.candidates[j], mapId, side, jobs: [job(p.candidates[i], p.candidates[j], null, mapId, side)] });
  } else {
    const subjects: [string, PlannedJob['version']][] = p.mode === 'compare'
      ? [...p.baselines.map(x => [x, 'baseline'] as [string, 'baseline']), ...p.candidates.map(x => [x, 'candidate'] as [string, 'candidate'])]
      : p.candidates.map(x => [x, null] as [string, null]);
    for (const mapId of p.maps) for (const opponent of p.opponents) for (const side of p.sides)
      cells.push({ opponent, mapId, side, jobs: subjects.map(([s, v]) => job(s, opponent, v, mapId, side)) });
  }
  const only = p.only && p.mode !== 'roundrobin' ? new Set(p.only) : null;
  const jobs = order(only ? cells.filter(c => only.has(`${c.opponent}|${c.mapId}|${c.side}`)) : cells, p.order).flatMap(c => c.jobs);
  if (p.mode === 'calibration' || p.mode === 'parity') {
    const stages = p.mode === 'parity' ? [1, 1] : p.stages ?? [1];
    return stages.flatMap((_, stage) => jobs.map(j => ({ ...j, stage }))).map((j, seq) => ({ ...j, seq }));
  }
  return jobs.map((j, seq) => ({ ...j, seq, stage: 0 }));
}

function order<T extends { opponent: string; mapId: string; side: Side }>(cells: T[], how: RunOrder): T[] {
  if (how === 'by-map') return cells;
  if (how === 'by-opponent') { const o = [...new Set(cells.map(c => c.opponent))]; return o.flatMap(x => cells.filter(c => c.opponent === x)); }
  // interleave: the k-th cell of every map, then the (k+1)-th of every map
  const byMap = new Map<string, T[]>();
  for (const c of cells) { const l = byMap.get(c.mapId); if (l) l.push(c); else byMap.set(c.mapId, [c]); }
  const lists = [...byMap.values()], out: T[] = [];
  for (let k = 0; out.length < cells.length; k++) for (const l of lists) if (l[k]) out.push(l[k]);
  return out;
}
