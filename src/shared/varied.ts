import type { Group, MapEntry } from './types';

/** one random map from each size group, small to large, never from a holdout set. Pressing it again gives other maps as long as there are any. */
export function varied(maps: MapEntry[], groups: Group[], n: number, last: string[] = [], rnd: () => number = Math.random): string[] {
  const hold = new Set(groups.filter(g => g.kind === 'maps' && g.holdout).flatMap(g => g.members)), l = maps.filter(m => !m.problem && !hold.has(m.id)), area = (m: MapEntry) => m.width * m.height, any = <T,>(x: T[]) => x[Math.floor(rnd() * x.length)]; if (l.length <= n) return l.sort((a, b) => area(a) - area(b)).map(m => m.id);
  const sizes = [...new Set(l.map(area))].sort((a, b) => a - b), k = Math.min(n, sizes.length), out: MapEntry[] = [], old = new Set(last);
  for (let i = 0; i < k; i++) { const band = new Set(sizes.slice(Math.floor(i * sizes.length / k), Math.floor((i + 1) * sizes.length / k))), pool = l.filter(m => band.has(area(m))), fresh = pool.filter(m => !old.has(m.id)); out.push(any(fresh.length ? fresh : pool)); }
  while (out.length < n) { const rest = l.filter(m => !out.includes(m)), fresh = rest.filter(m => !old.has(m.id)); out.push(any(fresh.length ? fresh : rest)); }
  return out.sort((a, b) => area(a) - area(b)).map(m => m.id);
}
