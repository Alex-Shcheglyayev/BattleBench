export const pct = (x: number | null, digits = 0) => x === null ? 'n/a' : `${x.toFixed(digits)}%`;
export const signed = (x: number | null, digits = 1) => { if (x === null) return 'n/a'; const r = Number(x.toFixed(digits)); return `${r > 0 ? '+' : r < 0 ? '\u2212' : ''}${Math.abs(r)} pp`; };
export function duration(s: number | null): string {
  if (s === null || !isFinite(s)) return 'n/a';
  s = Math.round(s);
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
}
export function bytes(n: number | null): string {
  if (n === null) return 'n/a';
  for (const [u, f] of [['GB', 1e9], ['MB', 1e6], ['kB', 1e3]] as const) if (n >= f) return `${(n / f).toFixed(n >= 100 * f ? 0 : 1)} ${u}`;
  return `${n} B`;
}
export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
