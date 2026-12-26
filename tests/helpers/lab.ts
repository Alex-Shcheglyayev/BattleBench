import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Service, type BaseHost, type Desktop } from '../../src/main/service';
import { processOwnership, startProcess } from '../../src/main/host';
import { season } from '../../src/main/adapters';
import { collectWithDigest, firstDifference, flagsOf, studyOf, openFile } from '../../src/main/read';
import { readArt } from '../../src/main/art';
import { standings } from '../../src/shared/bench';
import type { PlanInput } from '../../src/shared/types';

/** A Service on a throwaway folder. Games are played by the demo engine in real child processes, never by Battlecode. */
const ENGINE = path.resolve('node_modules/.cache/battlebench/demo-engine.cjs');
export interface Lab { s: Service; root: string; host: BaseHost; starts: () => number; maxAtOnce: () => number; env: Record<string, string>; saved: string[]; close(): Promise<void> }
export const tmp = (n = 'lab') => fs.mkdtempSync(path.join(os.tmpdir(), `battlebench ${n} ü&(1) `));       // spaces, Unicode and shell characters on purpose
export async function lab(o: { root?: string; env?: Record<string, string>; host?: Partial<BaseHost>; desk?: Partial<Desktop>; demo?: boolean } = {}): Promise<Lab> {
  const root = o.root ?? tmp(), env: Record<string, string> = { BATTLEBENCH_DEMO_MS: '25', ...o.env }, saved: string[] = []; let n = 0, live = 0, max = 0;
  const host: BaseHost = { ...processOwnership, start: (l, out, err) => { n++; live++; max = Math.max(max, live); const p = l.runtime === 'demo' ? startProcess(process.execPath, [ENGINE, ...l.args], l.cwd, out, err, false, { ...process.env, ...env }) : startProcess(l.file, l.args, l.cwd, out, err, false); p.onExit(() => { live--; }); return p; }, collect: async (s, d, e) => collectWithDigest(s, d, e), same: async (s, a, b) => firstDifference(s, a, b), study: async (s, f, x) => studyOf(s, f, x), art: async f => readArt(f), standings: async o => standings(o.manifest, o.suite, o.builds, o.champion, o.opened), metrics: async (s, f) => season(s)!.metrics(fs.readFileSync(f)), open: async (s, f, x) => openFile(s, f, x), flags: async (s, f, x) => flagsOf(s, f, x), ...o.host };
  const desk: Desktop = { pickFolder: async () => null, pickFiles: async () => [], pickFile: async () => null, saveFile: async name => { const f = path.join(root, 'export-' + name); saved.push(f); return f; }, reveal: () => {}, openPath: async () => '', launch: () => {}, copy: () => {}, ...o.desk };
  const s = new Service(root, host, desk, 'test', () => {}); await s.init(20); if (o.demo !== false) await s.openDemo();
  return { s, root, host, starts: () => n, maxAtOnce: () => max, env, saved, close: () => s.shutdown() };
}
export function plan(s: Service, o: Partial<PlanInput> & { nMaps?: number } = {}): PlanInput {
  const { nMaps, ...x } = o, b = (p: string) => s.bots().find(i => i.package === p)!.id;
  return { mode: 'compare', name: '', baselines: [b('kestrel_v1')], candidates: [b('kestrel_v2')], opponents: [b('marlin')], maps: s.maps().slice(0, nMaps ?? 2).map(m => m.id), sides: ['A', 'B'], order: 'interleave', workers: 3, retention: 'all', purpose: 'tuning', changeSummary: '', reuse: false, ...x };
}
export function go(s: Service, p: PlanInput) { const v = s.preview(p); return s.start({ plan: p, games: v.games, starts: v.starts }); }
export async function until(f: () => unknown, ms = 30000, what = 'condition') { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 15)); } }
export const status = (s: Service, id: string) => s.experiments().find(e => e.id === id)!.status;
export const ended = (s: Service, id: string) => until(() => ['done', 'cancelled', 'failed'].includes(status(s, id)), 45000, `end of experiment, now ${status(s, id)}`);
