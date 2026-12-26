import fs from 'node:fs';
import path from 'node:path';
import type { MapData } from './bc26-files';
import type { Collected, LaunchSpec, Season } from './types';
import { CHECKPOINTS } from './bc26-files';
import type { ReplayMetrics } from '../../shared/types';

/** The demo season: invented maps, bots and results, played by demo-engine.ts. Nothing in here comes from Battlecode. */
export interface DemoReplay { demo: true; teamA: string; teamB: string; map: string; winner: 'A' | 'B'; rounds: number; reason: string; seed: number }
export const demo: Season = {
  id: 'demo', label: 'Demo', replayExt: '.demo.json', mapExt: '.demomap.json', enabled: true,
  seed: { supported: false, why: 'Demo maps have one seed each, like Battlecode 2026 maps.' },
  readMap(b) { return JSON.parse(new TextDecoder().decode(b)) as MapData; },
  metrics(b) {
    const r = JSON.parse(new TextDecoder().decode(b)) as DemoReplay; let s = r.seed; const rnd = () => (s = s * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff;
    const base = [0, 1].map(() => 0.75 + 0.35 * rnd()), up = r.winner === 'A' ? [base[0] * 1.3, base[1]] : [base[0], base[1] * 1.3], out: ReplayMetrics = { rounds: r.rounds, teams: [r.teamA, r.teamB].map(x => ({ name: x, package: x })), checkpoints: [], firstContact: 25 + Math.floor(rnd() * 40), series: { round: [], delivered: [[], []], units: [[], []] } };
    for (let i = 5; i <= r.rounds; i += 5) { out.series.round.push(i); for (const t of [0, 1]) { out.series.delivered[t].push(Math.round(i * 4 * up[t] + rnd() * 30)); out.series.units[t].push(Math.round(Math.min(30, 4 + i / 6) * up[t])); } }
    for (const c of CHECKPOINTS) if (c <= r.rounds) out.checkpoints.push({ round: c, values: { delivered: [Math.round(c * 4 * up[0]), Math.round(c * 4 * up[1])], bank: [Math.round(900 - c * 2 * rnd()), Math.round(900 - c * 2 * rnd())], babies: [Math.round((4 + c / 8) * up[0]), Math.round((4 + c / 8) * up[1])], kings: [1, 1], kingHealth: [600 - Math.round(c * rnd()), 600 - Math.round(c * rnd())], deaths: [Math.round(c / 12 * rnd()), Math.round(c / 12 * rnd())], stationary: [20 + 20 * rnd(), 20 + 20 * rnd()], nearSpawn: [Math.round(5 * rnd()), Math.round(5 * rnd())] } });
    return out;
  },
  launch(s: LaunchSpec) { return { runtime: 'demo', file: 'demo-engine', cwd: s.dir, args: [`battlebench.attempt=${s.attemptId}`, s.dir, path.join(s.a.classes, 'bot.json'), path.join(s.b.classes, 'bot.json'), path.join(s.map.dir, s.map.name + demo.mapExt)] }; },
  collect(dir, expect): Collected {
    const f = path.join(dir, 'match.partial.demo.json'), done = path.join(dir, 'match.demo.json'), use = fs.existsSync(done) ? done : f; let detail = ''; try { detail = fs.readFileSync(path.join(dir, 'stderr.log'), 'utf8').slice(-3000); } catch { /* none */ }
    if (!fs.existsSync(use)) return { ok: false, error: 'The demo engine stopped without a result', detail };
    try { const r = JSON.parse(fs.readFileSync(use, 'utf8')) as DemoReplay; if (!r.demo || r.teamA !== expect.a || r.teamB !== expect.b || r.map !== expect.map || !(r.rounds > 0) || r.winner !== 'A' && r.winner !== 'B') throw new Error('unexpected content'); if (use === f) fs.renameSync(f, done); return { ok: true, winner: r.winner, rounds: r.rounds, reason: r.reason, replay: done }; }
    catch (e) { return { ok: false, error: `Demo result cannot be read: ${e instanceof Error ? e.message : e}`, detail }; }
  },
};
