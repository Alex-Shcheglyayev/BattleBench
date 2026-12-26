import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from './files';
import type { MapData } from './adapters/bc26-files';

/** Writes the invented demo project. Terrain comes from a small generator, so nothing is taken from the game. */
const NAMES: [string, number, number, 'rotation' | 'horizontal' | 'vertical'][] = [['Lantern Row', 40, 30, 'rotation'], ['Switchback', 34, 34, 'rotation'], ['Cold Cellar', 30, 30, 'horizontal'], ['Granary', 46, 28, 'vertical'], ['Two Doors', 30, 40, 'rotation'], ['Brickyard', 38, 38, 'rotation'], ['Long Pantry', 56, 24, 'vertical'], ['Attic', 28, 28, 'horizontal'], ['Drainworks', 44, 36, 'rotation'], ['Open Field', 40, 40, 'rotation']];
export function demoMap(name: string, w: number, h: number, sym: 'rotation' | 'horizontal' | 'vertical', k: number): MapData & { bias: Record<string, number> } {
  let s = 7919 * (k + 3); const rnd = () => (s = Math.imul(s, 48271) % 2147483647, (s < 0 ? s + 2147483647 : s) / 2147483647), g = new Array<string>(w * h).fill('.');
  const mir = (x: number, y: number): [number, number] => sym === 'rotation' ? [w - 1 - x, h - 1 - y] : sym === 'vertical' ? [w - 1 - x, y] : [x, h - 1 - y], put = (x: number, y: number, c: string) => { if (x < 0 || y < 0 || x >= w || y >= h) return; g[y * w + x] = c; const [a, b] = mir(x, y); g[b * w + a] = c; };
  const rooms = k === 9 ? 3 : 9 + k; for (let i = 0; i < rooms; i++) { const x = Math.floor(rnd() * w), y = Math.floor(rnd() * h), len = 4 + Math.floor(rnd() * 11), across = rnd() < 0.5; for (let j = 0; j < len; j++) if (j % 6 !== 3) put(x + (across ? j : 0), y + (across ? 0 : j), '#'); }
  for (let i = 0; i < 26; i++) { const x = Math.floor(rnd() * w), y = Math.floor(rnd() * h); if (g[y * w + x] === '.') put(x, y, 'd'); }
  let mines = 0; while (mines < 4) { const x = 2 + Math.floor(rnd() * (w - 4)), y = 2 + Math.floor(rnd() * (h - 4)); if (g[y * w + x] === '.') { put(x, y, 'm'); mines++; } }
  const ax = 4, ay = sym === 'horizontal' ? 4 : 5, [bx, by] = mir(ax, ay); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const p = (ay + dy) * w + ax + dx, [x, y] = mir(ax + dx, ay + dy); g[p] = dx || dy ? '.' : 'a'; g[y * w + x] = '.'; } g[by * w + bx] = 'b';
  return { name, width: w, height: h, symmetry: sym, seed: 1000 + k, grid: g.join(''), mines: g.filter(c => c === 'm').length, walls: g.filter(c => c === '#').length, dirt: g.filter(c => c === 'd').length, bias: { kestrel: (rnd() - 0.45) * 1.6, marlin: (rnd() - 0.5) * 1.2, basilisk: (rnd() - 0.5) * 1.2 } };
}
const BOTS = [['kestrel_v1', 'Kestrel v1', 'kestrel', 0, false], ['kestrel_v2', 'Kestrel v2', 'kestrel', 1.1, false], ['kestrel_v2_debug', 'Kestrel v2 debug', 'kestrel', 1.1, true], ['marlin', 'Marlin', 'marlin', 0.35, false], ['basilisk', 'Basilisk', 'basilisk', 0.7, false]] as const;
export function writeDemoProject(dir: string) {
  const notes = path.join(dir, 'battlebench.json'); if (!fs.existsSync(notes)) writeAtomic(notes, JSON.stringify({ bots: BOTS.map(([pkg, , team]) => ({ package: pkg, owner: team === 'kestrel' ? 'mine' : 'reference', ...(pkg === 'kestrel_v2' ? { builtOn: 'kestrel_v1' } : {}) })) }, null, 1));
  if (fs.existsSync(path.join(dir, 'battlebench-demo.json'))) return dir;
  for (const [pkg, name, team, strength, debug] of BOTS) writeAtomic(path.join(dir, 'bots', pkg, 'bot.json'), JSON.stringify({ package: pkg, name, team, strength, ...(pkg.startsWith('kestrel_v2') ? { large: -2.2 } : {}), debug, version: '1' }, null, 1));
  NAMES.forEach(([n, w, h, s], k) => writeAtomic(path.join(dir, 'maps', `${n}.demomap.json`), JSON.stringify(demoMap(n, w, h, s, k))));
  writeAtomic(path.join(dir, 'battlebench-demo.json'), '{"demo":true}');
  return dir;
}
