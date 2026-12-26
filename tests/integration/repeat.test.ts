import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { find } from '../../src/main/find';
import { defaultLimits } from '../../src/shared/replay/flags';
import { startProcess } from '../../src/main/host';
import { ended, go, lab } from '../helpers/lab';
import { replayFile } from '../helpers/bc26';
import { M1, project, rounds } from '../helpers/project';

describe('repeat check, loss report and codes from a screenshot', () => {
  it('compares a repeated game turn by turn, finds games by code and reads what goes with losing', async () => {
    const d = project(), args: string[][] = []; let n = 0;
    const L = await lab({ demo: false, host: { start: (l, o, e) => { args.push(l.args); const p = (k: string) => l.args.find(x => x.startsWith(`-Dbc.${k}=`))!.slice(6 + k.length), a = p('game.team-a'), b = p('game.team-b'), odd = ++n === 3, m = odd ? 7 : 5; fs.writeFileSync(path.join(l.cwd, p('server.save-file')), replayFile({ a, b, map: M1, rounds: rounds(m), winner: odd ? 2 : 1 })); return startProcess(process.execPath, ['-e', `console.log('${odd ? b : a} (${odd ? 'B' : 'A'}) wins (round ${m})')`], l.cwd, o, e, false); } } });
    try {
      await L.s.openProject(d); L.s.saveSettings({ minFreeGb: 0 }); L.s.trustProject(true); const b = (p: string) => L.s.bots().find(x => x.package === p)!.id, id = go(L.s, { mode: 'head2head', name: 'First', baselines: [], candidates: [b('alpha')], opponents: [b('Rival41')], maps: L.s.maps().filter(m => m.name === 'Small').map(m => m.id), sides: ['A', 'B'], order: 'interleave', workers: 1, retention: 'all', purpose: 'tuning', changeSummary: '', reuse: false }); await ended(L.s, id);
      const r = L.s.results(id).rows; expect(r.map(x => [x.status, x.error])).toEqual([['done', null], ['done', null]]); expect(args[0]).toContain('-Dbc.engine.debug-methods=true'); expect(await L.s.repeats(id)).toEqual([]);
      expect(() => L.s.repeatGames({ jobs: r.map(x => x.jobId), starts: 1 })).toThrow(/approved/); const two = L.s.repeatGames({ jobs: r.map(x => x.jobId), starts: 2 }); await ended(L.s, two); expect(L.s.experiments().find(e => e.id === two)!.name).toBe('Repeat check of First'); expect(args).toHaveLength(4);
      const rep = await L.s.repeats(two); expect(rep).toHaveLength(2); expect(await L.s.repeats(id)).toEqual(rep); const bad = rep.find(x => !x.same)!, ok = rep.find(x => x.same)!; expect(ok).toMatchObject({ map: 'Small', round: null }); expect(bad.a.winner).not.toBe(bad.b.winner); expect(bad.what).not.toBe('');
      const o = await L.s.openReplay({ job: r[0].jobId }), f = L.s.findReplay(o.doc.digest.slice(0, 6).toUpperCase()); expect(f[0]).toMatchObject({ map: 'Small', a: 'alpha', b: 'Rival41' }); expect(L.s.findReplay('ffffffff')).toEqual([]);
      const s = await L.s.studyReplay({ ref: { job: r[0].jobId }, limits: defaultLimits() }); expect(s.facts.winner).toBe('A'); expect(Array.isArray(s.flags)).toBe(true); expect(await L.s.studyReplay({ ref: { job: r[0].jobId }, limits: defaultLimits() })).toEqual(s);
      expect(find(L.root, o.doc.digest.slice(0, 6), 3, 10)).toMatch(/Small[\s\S]*End of round 3:[\s\S]*Orders of 10/); expect(find(L.root, 'ffffff')).toContain('No replay');
      const g = L.s.botGames(b('alpha')); expect(g).toHaveLength(2); expect(g[0]).toMatchObject({ foe: 'Rival41', map: 'Small', build: 'now', replay: true });
      L.s.saveSettings({ indicators: false }); const three = L.s.repeatGames({ jobs: [r[0].jobId], starts: 1 }); await ended(L.s, three); expect(args.at(-1)!.some(x => x.startsWith('-Dbc.engine.debug-methods='))).toBe(true);
    } finally { await L.close(); }
  });
  it('merges games from result files into the games of a bot, each match once', async () => {
    const d = project(); fs.writeFileSync(path.join(d, 'battlebench.json'), JSON.stringify({ results: ['r.csv'], bots: [{ package: 'Rival41', label: '#1 (rival)' }] })); fs.writeFileSync(path.join(d, 'r.csv'), 'bot,opponent,map,side,result,rounds\nalpha,Rival41,Small,A,L,200\nalpha,Rival41,Small,B,W,300\nalpha,Rival38,Hall,A,W,90\n'); const L = await lab({ demo: false }); try { await L.s.openProject(d); const g = L.s.botGames(L.s.bots().find(x => x.package === 'alpha')!.id); expect(g.map(x => [x.foe, x.map, x.side, x.o, x.rounds, x.build])).toEqual(expect.arrayContaining([['#1 (rival)', 'Small', 'A', 'loss', 200, 'file'], ['Rival38', 'Hall', 'A', 'win', 90, 'file']])); expect(g).toHaveLength(3); } finally { await L.close(); }
  });
}, 60000);
