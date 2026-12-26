import { E, KING, RAT, type ReplayDoc } from './types';
import { timeline, type Index } from './query';
import type { Tape } from './world';

/**
 * The life of one unit as blocks: what it was after, and inside each block the steps it took for that.
 * With debug labels both come from the bot itself. Without them the blocks are worked out from what it did, and there is no reason to show.
 */
export interface Turn { row: number; round: number; label: string | null; /** what it did with this turn, in the words of the bot or worked out */ step: string; /** the reason or details behind the step */ why: string; /** a better option it looked at and turned down */ not: string; /** heading of the move, '' when it stood */ go: string; did: string[]; x: number; y: number; hp: number; bc: number }
export interface Step { key: string; title: string; why: string; turns: Turn[] }
export interface Order { title: string; more: string[]; from: number; to: number; row: number; steps: Step[]; turns: number; path: string; tile: number; did: { t: string; n: number }[]; not: { t: string; n: number }[] }
export interface Orders { said: boolean; list: Order[] }

const COMPASS = (dx: number, dy: number) => `${dy > 0 ? 'N' : dy < 0 ? 'S' : ''}${dx > 0 ? 'E' : dx < 0 ? 'W' : ''}`;
const plain = (s: string) => s.replace(/\(\s*-?\d+\s*,\s*-?\d+\s*\)/g, '()').replace(/-?\d+/g, '#').trim();
/** numbers that count up every turn must not start a new block, a new target tile must */
const loose = (s: string) => s.split(/(\(\s*-?\d+\s*,\s*-?\d+\s*\))/).map((p, i) => i % 2 ? p.replace(/\s/g, '') : p.replace(/-?\d+/g, '#')).join('').trim();
/** "MOVE | route 4 | not: fight, behind a wall | ECON to (11,54) | bc ..." */
export function splitLabel(l: string): { step: string; why: string; not: string; goal: string | null; more: string[] } {
  const p = l.split('|').map(x => x.trim()).filter(x => x && !/^bc\b/.test(x)), step = p.shift() ?? '', no = p.findIndex(x => /^not:/i.test(x)), not = no >= 0 ? p.splice(no, 1)[0].replace(/^not:\s*/i, '') : '';
  let g = p.findIndex(x => /^[A-Z].*\bto \(\s*\d+\s*,\s*\d+\s*\)/.test(x)); if (g < 0) g = p.findIndex(x => /^[A-Z][A-Z_]{2,}\b/.test(x)); return { step, not, goal: g >= 0 ? p[g] : null, why: (g >= 0 ? p.slice(0, g) : p).join(', '), more: g >= 0 ? p.slice(g + 1) : [] };
}
/** N×3, NE×2, … */
function pathOf(l: Turn[]): string { const o: { d: string; n: number }[] = []; for (const t of l) if (t.go) { if (o.at(-1)?.d === t.go) o.at(-1)!.n++; else o.push({ d: t.go, n: 1 }); } return o.map(x => x.n > 1 ? `${x.d}×${x.n}` : x.d).join(' '); }
const count = (l: string[]) => { const m = new Map<string, number>(); for (const x of l) m.set(x, (m.get(x) ?? 0) + 1); return [...m].map(([t, n]) => ({ t, n })).sort((a, b) => b.n - a.n); };

const mineOnly = (x: string) => !/^(Bitten|Got|Lost health|Gained|Something|Hit|Stunned|Let go|Thrown by|Picked up by|Stepped)/.test(x);
/** a word for each turn of a bot that says nothing, smoothed so that a fight with a pause in it stays one fight */
function guess(t: Turn[], cool: (i: number) => boolean): string[] {
  const has = (x: Turn, r: RegExp) => x.did.some(y => mineOnly(y) && r.test(y)), k = t.map((x, i) => has(x, /^(Bit|Threw|Picked up enemy|Scratched|Pounced)/) ? 'Fighting' : has(x, /^(Built rat|Laid a)/) ? 'Building' : has(x, /cheese/) ? 'Cheese' : has(x, /dirt/) ? 'Digging' : x.go ? 'Walking' : cool(i) ? '' : 'Standing still'), weak = (v: string) => v === '' || v === 'Walking' || v === 'Standing still';
  for (const strong of ['Fighting', 'Building', 'Digging']) for (let i = 0, last = -99; i < k.length; i++) if (k[i] === strong) { if (i - last <= 5) for (let j = last + 1; j < i; j++) if (weak(k[j])) k[j] = strong; last = i; }
  for (let i = 0; i < k.length; i++) if (k[i] === '') k[i] = i ? k[i - 1] : 'Standing still';
  for (let i = 0; i < k.length;) { let e = i; while (e < k.length && k[e] === k[i]) e++; if (k[i] === 'Standing still' && e - i <= 3 && i > 0) k.fill(k[i - 1], i, e); i = e; } return k;
}
export function ordersOf(d: ReplayDoc, ix: Index, tape: Tape, u: number): Orders {
  const W = d.map.width, acts = new Map<number, string[]>(); for (const e of timeline(d, ix, tape, u)) if (e.row >= 0 && !['label', 'idle', 'move', 'life', 'message'].includes(e.kind)) (acts.get(e.row) ?? acts.set(e.row, []).get(e.row)!).push(e.text + (e.delta && e.kind === 'fight' ? ` (${e.delta.replace(/, now.*/, ' health')})` : ''));
  const turns: Turn[] = []; let q = 0, prev = -1, said = false;
  for (let i = d.unitOff[u]; i < d.unitOff[u + 1]; i++) {
    const k = d.unitRows[i]; while (d.roundRow[q + 1] <= k) q++; let label: string | null = null; for (let a = d.rowEv[k]; a < d.rowEv[k + 1]; a++) if (d.ev[a] === E.label) label = d.strings[d.ea[a]]; if (label) said = true;
    const x0 = prev < 0 ? d.bx[u] : d.x[prev], y0 = prev < 0 ? d.by[u] : d.y[prev], a = acts.get(k) ?? []; turns.push({ row: k, round: d.rounds[q], label, step: '', why: '', not: '', go: COMPASS(d.x[k] - x0, d.y[k] - y0), did: a, x: d.x[k], y: d.y[k], hp: d.hp[k], bc: d.bc[k] }); prev = k;
  }
  const kinds = said ? [] : guess(turns, i => i > 0 && d.mc[turns[i - 1].row] >= 20), list: Order[] = []; let goalKey = '', last: Order | null = null;
  turns.forEach((t, i) => {
    let goal: string, more: string[] = [], key: string;
    if (t.label) { const s = splitLabel(t.label); t.step = s.step; t.why = s.why; t.not = s.not; goal = s.goal ?? s.step; more = s.more; key = 'L' + loose(goal); }
    else if (said) { t.step = 'No label this turn'; goal = last ? last.title : 'No label yet'; key = last ? goalKey : 'none'; }       // cut off, or not reached: it still belongs to what it was doing
    else { goal = kinds[i]; key = 'W' + goal; const own = t.did.filter(mineOnly); t.step = own[0]?.replace(/ \([−+].*/, '') ?? (t.go ? `Moved ${t.go}` : i > 0 && d.mc[turns[i - 1].row] >= 20 ? 'Legs cooling down' : 'Stood still'); }
    if (!last || key !== goalKey) { const m = /\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(goal), tile = m ? Number(m[1]) + W * Number(m[2]) : -1; last = { title: goal, more, from: t.round, to: t.round, row: t.row, steps: [], turns: 0, path: '', tile: tile >= 0 && tile < W * d.map.height && Number(m![1]) < W ? tile : -1, did: [], not: [] }; list.push(last); goalKey = key; }
    last.to = t.round; last.turns++; if (more.length) last.more = more; const sk = plain(t.step), s = last.steps.at(-1); if (s && s.key === sk) { s.turns.push(t); s.title = t.step; s.why = t.why || s.why; } else last.steps.push({ key: sk, title: t.step, why: t.why, turns: [t] });
  });
  for (const o of list) { const all = o.steps.flatMap(s => s.turns); o.path = pathOf(all); o.did = count(all.flatMap(t => t.did.map(x => x.replace(/ \(.*/, '').replace(/ (at|towards) \d+, \d+$/, '').replace(/^(Built rat|Bit enemy|Picked up enemy|Threw enemy|Bitten by enemy) \d+$/, '$1')))).slice(0, 6); o.not = count(all.map(t => t.not).filter(Boolean)).slice(0, 4); if (!said && o.title === 'Walking') { const z = all.at(-1)!; o.title = `Walking to ${z.x}, ${z.y}`; o.tile = z.x + W * z.y; } }
  return { said, list };
}
export const stepPath = (s: Step) => pathOf(s.turns);
/** the block and step a unit was in at a moment, given the number of applied turns */
export function currentOrder(o: Orders, row: number): { order: number; step: number } { let a = -1; for (let i = 0; i < o.list.length && o.list[i].row < row; i++) a = i; let s = -1; if (a >= 0) o.list[a].steps.forEach((x, i) => { if (x.turns[0].row < row) s = i; }); return { order: a, step: s }; }
export const isWorker = (d: ReplayDoc, u: number) => d.kind[u] === RAT || d.kind[u] === KING;
