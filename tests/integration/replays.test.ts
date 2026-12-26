import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { defaultLimits } from '../../src/shared/replay/flags';
import { ended, go, lab, plan, tmp, type Lab } from '../helpers/lab';
import { relayReplay } from '../helpers/relay';

let L: Lab; afterEach(() => L?.close());
it('imports a replay as a copy, keeps marks and notes over a restart, and can clear what it worked out', async () => {
  const dir = tmp('replay'), f = path.join(dir, 'a game.bc26'), b = relayReplay(); fs.writeFileSync(f, b); let pick = [f]; const desk = { pickFiles: async () => pick }; L = await lab({ desk }); const [digest] = await L.s.importReplays(); expect(await L.s.importReplays()).toEqual([digest]); expect(L.s.importedReplays()).toMatchObject([{ digest, map: 'Relay', a: 'relaybot', winner: 'A', rounds: 80, missing: false }]); expect(L.starts()).toBe(0);
  const o = await L.s.openReplay({ import: digest }); expect(o.doc.total).toBe(80); expect(o.marks).toEqual([]); expect(o.mine).toBeNull(); L.s.saveMark({ id: null, digest, round: 70, unit: 41, text: 'look', tags: ['comms', 'comms'] }); L.s.saveReplayNote({ digest, notes: 'n', tags: ['x'] });
  const fl = await L.s.replayFlags({ ref: { import: digest }, limits: defaultLimits() }), derived = path.join(L.root, 'derived'); expect(Array.isArray(fl)).toBe(true); expect(fs.readdirSync(derived).length).toBe(1); L.s.clearDerived(); expect(fs.existsSync(derived)).toBe(false);
  const root = L.root; await L.close(); L = await lab({ root, desk, demo: false }); const again = await L.s.openReplay({ import: digest }); expect(again.marks).toMatchObject([{ round: 70, unit: 41, text: 'look', tags: ['comms'] }]); expect(again.notes).toBe('n');
  L.s.saveMark({ ...again.marks[0], text: 'changed' }); expect((await L.s.openReplay({ import: digest })).marks.map(m => m.text)).toEqual(['changed']); expect(L.s.deleteMark(again.marks[0].id)).toEqual([]);
  fs.writeFileSync(path.join(dir, 'bad.bc26'), 'no replay'); pick = [path.join(dir, 'bad.bc26')]; await expect(L.s.importReplays()).rejects.toThrow('bad.bc26'); expect(L.s.removeReplay(digest)).toEqual([]); await expect(L.s.openReplay({ import: digest })).rejects.toThrow(); expect(fs.readFileSync(f).equals(Buffer.from(b))).toBe(true);
});
it('says why a game cannot be shown', async () => {
  L = await lab(); const id = go(L.s, plan(L.s, { nMaps: 1 })); await ended(L.s, id); const g = L.s.results(id).rows[0]; await expect(L.s.openReplay({ job: g.jobId })).rejects.toThrow(/no replay that can be shown/); await expect(L.s.openReplay({ job: 'nope' })).rejects.toThrow('Unknown game');
});
