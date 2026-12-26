/** Stand-in for a game engine: decides an invented result from its inputs, waits a moment, writes a file. Used by demo mode and by the tests. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [, dir, fa, fb, fm] = process.argv.slice(2);
const read = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8')); const a = read(fa), b = read(fb), m = read(fm);
const h = createHash('sha256').update([a.package, a.version ?? '', b.package, b.version ?? '', m.name, m.seed].join('|')).digest(), u = h.readUInt32LE(0) / 2 ** 32;
const base = createHash('sha256').update([m.name, a.team ?? a.package, b.team ?? b.package].join('|')).digest().readUInt32LE(0) / 2 ** 32;    // builds of one team mostly play alike
const power = (x: { strength: number; large?: number }) => x.strength + (m.width * m.height >= 1500 ? x.large ?? 0 : 0);        // some invented bots are weak on large maps
const p = 1 / (1 + Math.exp(-(power(a) - power(b)) - (m.bias?.[a.team ?? ''] ?? 0) + (m.bias?.[b.team ?? ''] ?? 0)));
const winner = 0.25 * u + 0.75 * base < p ? 'A' : 'B', rounds = 140 + h[4] * 4, fault = process.env.BATTLEBENCH_FAULT ?? a.fault ?? b.fault ?? m.fault;
const out = path.join(dir, 'match.partial.demo.json'), ms = Number(process.env.BATTLEBENCH_DEMO_MS ?? 900 + h[5] * 9);
console.log(`demo: ${a.package} vs ${b.package} on ${m.name}`);
if (fault === 'crash') { console.error('demo engine: made to fail'); process.exit(3); }
if (fault === 'hang') setInterval(() => {}, 1000);
else setTimeout(() => {
  if (fault === 'garbage') fs.writeFileSync(out, '{"demo": tru');
  else if (fault !== 'noreplay') fs.writeFileSync(out, JSON.stringify({ demo: true, teamA: a.package, teamB: b.package, map: m.name, winner, rounds, reason: 'Demo result', seed: h.readUInt32LE(8) & 0xffff }));
  console.log(`demo: ${winner} wins (round ${rounds})`); process.exit(0);
}, ms);
