import fs from 'node:fs';
import path from 'node:path';
import { decode } from './adapters/bc26-replay';
import { fileDigest } from './read';
import { BC26, DIR_NAMES, RAT, KING, roundIndex } from '../shared/replay/types';
import { Tape } from '../shared/replay/world';
import { Index, trackValue, tracks } from '../shared/replay/query';
import { currentOrder, ordersOf } from '../shared/replay/orders';
import { findFlags } from '../shared/replay/flags';
import { walk } from './files';

/**
 * Command line helper: from the line under a map in a screenshot to what was going on there. Only reads files.
 *   node dist/main/find.cjs <data folder or folder with replays> <code> [round] [unit]
 */
export function find(root: string, code: string, round?: number, unit?: number): string {
  const hit = [...walk(root)].filter(f => f.rel.endsWith('.bc26')).map(f => f.abs).filter(f => fileDigest(fs.readFileSync(f)).startsWith(code.toLowerCase())); if (!hit.length) return `No replay below ${root} starts with ${code}.`;
  const d = decode(fs.readFileSync(hit[0])), ix = new Index(d), t = tracks(d, ix), r = Math.max(d.rounds[0], Math.min(round ?? d.total, d.rounds.at(-1)!)), tape = new Tape(d), w = tape.to(Tape.after(d, r)), q = roundIndex(d, r), bot = (s: number) => s > 1 ? 'cat' : d.teams[s].package, o: string[] = [`File: ${hit[0]}`, `${d.map.name} (${d.map.width}x${d.map.height}), A ${bot(0)} against B ${bot(1)}, ${d.winner ?? 'nobody'} won in round ${d.total}. ${d.reason}`, '', `End of round ${r}:`];
  for (const s of [0, 1]) o.push(`${s ? 'B' : 'A'} ${bot(s)}: ${trackValue(d, t, 'rats', s, q)} rats, ${trackValue(d, t, 'kings', s, q)} kings with ${trackValue(d, t, 'kingHp', s, q)} health, ${trackValue(d, t, 'bank', s, q)} cheese`);
  o.push('', 'unit  bot  tile  facing  health  cheese  label or what it is doing'); const show = [...d.id.keys()].filter(u => w.alive[u] && (unit === undefined || d.id[u] === unit)).sort((a, b) => d.team[a] - d.team[b] || (d.kind[b] === KING ? 1 : 0) - (d.kind[a] === KING ? 1 : 0));
  for (const u of show) { const now = d.kind[u] === RAT || d.kind[u] === KING ? ordersOf(d, ix, new Tape(d), u) : null, at = now ? currentOrder(now, w.at) : null; o.push(`${d.id[u]}${w.kind[u] === KING ? ' king' : ''}  ${bot(d.team[u])}  ${w.x[u]},${w.y[u]}  ${DIR_NAMES[w.dir[u]]}  ${w.hp[u]}  ${w.load[u]}  ${w.label[u] >= 0 ? d.strings[w.label[u]] : now && at && at.order >= 0 ? now.list[at.order].title : ''}`); }
  if (unit !== undefined) { const u = d.id.indexOf(unit); if (u >= 0) { o.push('', `Orders of ${unit}, rounds ${Math.max(0, r - 60)} to ${r + 30}:`); for (const b of ordersOf(d, ix, new Tape(d), u).list) if (b.to >= r - 60 && b.from <= r + 30) { o.push(`${b.from}-${b.to}  ${b.title}  ${b.path}  ${b.did.map(x => `${x.t} x${x.n}`).join(', ')}`); for (const s of b.steps) o.push(`    ${s.turns[0].round} (${s.turns.length})  ${s.title}${s.why ? ', ' + s.why : ''}`); } } }
  const near = findFlags(d, BC26, ix).filter(f => f.from <= r + 15 && f.to >= r - 15); if (near.length) o.push('', 'Patterns around this round:', ...near.map(f => `${f.from}-${f.to}  ${bot(f.side)}  ${f.kind}: ${f.why}`)); return o.join('\n');
}
const [root, code, round, unit] = process.argv.slice(2);
if (/^find\.cjs$/.test(path.basename(process.argv[1] ?? ''))) console.log(root && code ? find(root, code, round ? Number(round) : undefined, unit ? Number(unit) : undefined) : 'node find.cjs <folder> <code> [round] [unit]');
