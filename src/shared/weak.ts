import type { Outcome, Side } from './types';
/** one game of one bot, wherever its result came from */
export interface BotGame { foe: string; map: string; side: Side; o: Outcome; rounds: number | null; job: string | null; replay: boolean; build: 'now' | 'older' | 'file' }
export interface Spot { key: string; n: number; w: number; l: number; rate: number; /** wins that are missing compared with what the bot usually gets against the same opponents, or on the same maps */ missing: number; /** too far off to be luck alone, by a rough test */ solid: boolean; lossRound: number | null }
export const median = (l: number[]) => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b); return s[s.length >> 1]; };
/** Groups games and says how many wins are missing in each group. `other` is what the comparison keeps fixed, so that a map is not blamed for a strong opponent. */
export function spots(games: BotGame[], by: (g: BotGame) => string, other: (g: BotGame) => string): Spot[] {
  const base = new Map<string, [number, number]>(), all = games.length ? games.filter(g => g.o === 'win').length / games.length : 0; for (const g of games) { const b = base.get(other(g)) ?? base.set(other(g), [0, 0]).get(other(g))!; b[1]++; if (g.o === 'win') b[0]++; }
  const o = new Map<string, BotGame[]>(); for (const g of games) (o.get(by(g)) ?? o.set(by(g), []).get(by(g))!).push(g);
  return [...o].map(([key, l]) => { let want = 0, v = 0; for (const g of l) { const [w, n] = base.get(other(g))!, p = n >= 4 ? w / n : all; want += p; v += p * (1 - p); } const w = l.filter(g => g.o === 'win').length, missing = want - w; return { key, n: l.length, w, l: l.filter(g => g.o === 'loss').length, rate: w / l.length, missing, solid: l.length >= 8 && v > 0 && missing / Math.sqrt(v) >= 2, lossRound: median(l.filter(g => g.o === 'loss' && g.rounds !== null).map(g => g.rounds!)) }; }).sort((a, b) => b.missing - a.missing || a.key.localeCompare(b.key));
}
