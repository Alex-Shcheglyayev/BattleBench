/**
 * A decoded replay: every turn, action and round total of one game in flat columns, so that it can be handed from the reading thread to the window
 * without copying and searched without building objects. Nothing in here is interpreted. What the numbers mean for one season stands in `Rules`.
 */
export const DECODER = 3;
/** action kinds, in the numbering of the 2026 file format. Other seasons map theirs onto these. */
export const E = { feed: 1, attack: 2, grab: 3, collide: 4, placeDirt: 5, breakDirt: 6, pickup: 7, cheese: 8, transfer: 9, scratch: 10, pounce: 11, placeTrap: 12, removeTrap: 13, trigger: 14, throw: 15, upgrade: 16, squeak: 17, damage: 18, stun: 19, spawn: 20, die: 21, label: 22, dot: 23, line: 24 } as const;
export const RAT = 1, KING = 2, CAT = 3;
export const TEAM_FIELDS = ['delivered', 'catDamage', 'kings', 'bank', 'babies', 'ratTraps', 'catTraps', 'dirt'] as const;
export type TeamField = typeof TEAM_FIELDS[number];
export interface ReplayMap { name: string; width: number; height: number; seed: number | null; symmetry: string; walls: Uint8Array; dirt: Uint8Array; mines: number[] }
export interface ReplayDoc {
  decoder: number; season: string; digest: string; bytes: number; specVersion: string;
  teams: { name: string; package: string }[]; map: ReplayMap; maxRounds: number;
  winner: 'A' | 'B' | null; winType: number; reason: string; total: number; finished: boolean; warnings: string[];
  /** engine round number of each recorded round */
  rounds: Int32Array; roundRow: Uint32Array;
  /** one row for each recorded turn, in the order of the file. A carrier and a thrown rat can have more than one row in a round. */
  unit: Uint16Array; hp: Int16Array; load: Int32Array; mc: Int16Array; tc: Int16Array; ac: Int16Array; bc: Int32Array; x: Uint8Array; y: Uint8Array; dir: Uint8Array; coop: Uint8Array;
  /** actions of a row stand before the values of that row took effect */
  rowEv: Uint32Array; ev: Uint8Array; ea: Int32Array; eb: Int32Array; ec: Int32Array; strings: string[];
  diedOff: Uint32Array; died: Uint16Array; totals: Int32Array;
  /** units, by the order in which they appeared. `unit`, `died` and unit arguments of actions are positions in these lists. */
  id: Int32Array; team: Int8Array; kind: Uint8Array; born: Int32Array; bornRow: Int32Array; bx: Uint8Array; by: Uint8Array; bdir: Uint8Array; parent: Int32Array;
  /** round of the death record, -1 when there is none; how: 1 = died in somebody's turn, 2 = exception, 3 = removed at the end of a round */
  gone: Int32Array; goneRow: Int32Array; how: Uint8Array;
  unitOff: Uint32Array; unitRows: Uint32Array;
}
/** totals[(round index * 2 + side) * 8 + field] */
export const total = (d: ReplayDoc, r: number, side: number, f: TeamField) => d.totals[(r * 2 + side) * 8 + TEAM_FIELDS.indexOf(f)];
export const roundIndex = (d: ReplayDoc, round: number): number => { let a = 0, b = d.rounds.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (d.rounds[m] <= round) a = m; else b = m - 1; } return a; };
export const roundOfRow = (d: ReplayDoc, row: number): number => { let a = 0, b = d.rounds.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (d.roundRow[m] <= row) a = m; else b = m - 1; } return a; };
/** `q` is the place of the round in the file (0 is engine round 1). A round that is still being played has the same number in the official viewer; its end state shows there as the start of the next one. */
export const viewerRound = (q: number, ended: boolean) => q + (ended ? 2 : 1);

/** What has to be known about a season to look at its games. */
export interface Rules {
  dirs: [number, number][];                                                        // step for each recorded heading, 0 = none
  kinds: Record<number, { name: string; size: number; from: number; sight: number; cone: number; hp: number; bytecodes: number; reach: number }>;   // `from`: lowest offset of the footprint
  hear: number; keep: number; biteDamage: number; ready: number; arraySize: number;
}
export const BC26: Rules = {
  dirs: [[0, 0], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]],
  kinds: { 1: { name: 'Rat', size: 1, from: 0, sight: 20, cone: 90, hp: 100, bytecodes: 17500, reach: 2 }, 2: { name: 'Rat king', size: 3, from: -1, sight: 25, cone: 360, hp: 600, bytecodes: 20000, reach: 8 }, 3: { name: 'Cat', size: 2, from: 0, sight: 17, cone: 180, hp: 4000, bytecodes: 17500, reach: 13 } },
  hear: 16, keep: 5, biteDamage: 10, ready: 10, arraySize: 64,
};
export const DIR_NAMES = ['none', 'west', 'southwest', 'south', 'southeast', 'east', 'northeast', 'north', 'northwest'];
/** the engine's own test for "can this unit sense this tile", for the place and heading it has in the given moment */
export function sees(R: Rules, kind: number, ux: number, uy: number, dir: number, x: number, y: number): boolean {
  const k = R.kinds[kind]; if (!k) return false; if (ux === x && uy === y) return true; const half = k.size % 2 === 0 ? 0.5 : 0, dx = x - ux - half, dy = y - uy - half;
  if (dx * dx + dy * dy > k.sight) return false;                                 // even-sized units measure from their middle
  if (dir === 0 || k.cone >= 360) return true; const [fx, fy] = R.dirs[dir], n = Math.hypot(dx, dy) * Math.hypot(fx, fy); return n === 0 || Math.acos(Math.max(-1, Math.min(1, (dx * fx + dy * fy) / n))) * 180 / Math.PI - 1e-3 <= k.cone / 2;
}
