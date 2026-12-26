import type { Db } from './db';
import type { BotEntry, BotHistory, BotInfo, OutsideRow, Tally } from '../shared/types';
import { sha } from './files';

/** What the user wrote down about the bots of a project, and what those bots have played. */
export class Library {
  constructor(private db: Db) {}
  info(project: string): Map<string, BotInfo> { return new Map(this.db.all('SELECT * FROM bot_info WHERE project_id=?', project).map(r => [r.bot_id as string, { notes: r.notes, hidden: !!r.hidden, owner: r.owner, family: r.family }])); }
  save(project: string, id: string, x: Partial<BotInfo>) {
    const o = this.info(project).get(id) ?? { notes: '', hidden: false, owner: null, family: null }, n = { ...o, ...x };
    this.db.run('INSERT INTO bot_info(project_id,bot_id,notes,hidden,owner,family) VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,bot_id) DO UPDATE SET notes=excluded.notes, hidden=excluded.hidden, owner=excluded.owner, family=excluded.family', project, id, n.notes, n.hidden ? 1 : 0, n.owner, n.family || null);
  }

  /** Results of one bot against everybody it met. A result belongs to the exact files that played: what an earlier content of the same folder did is listed apart. */
  history(project: string, b: BotEntry, demo: boolean): BotHistory {
    const snaps = new Map(this.db.all('SELECT * FROM snapshots WHERE is_demo=?', demo ? 1 : 0).map(s => [s.id as string, s])), mine = [...snaps.values()].filter(s => s.source_hash === b.contentHash && s.package === b.package || b.snapshotId === s.id || s.bot_id === b.id && !!s.bot_id), now = new Set(mine.filter(s => s.id === b.snapshotId || s.source_hash === b.contentHash && s.package === b.package).map(s => s.id as string));
    const games = mine.flatMap(s => this.db.all("SELECT j.*, a.winner, a.rounds, a.replay, e.name exp, e.created_at at, m.name map FROM jobs j JOIN attempts a ON a.id=j.result_attempt JOIN experiments e ON e.id=j.experiment_id JOIN maps m ON m.id=j.map_id WHERE j.status='done' AND (j.a=? OR j.b=?) ORDER BY e.created_at DESC, j.seq", s.id, s.id).map(j => ({ j, me: s.id as string })));
    const seen = new Set<string>(), cur = new Map<string, Tally>(), old = new Map<string, Tally>(), exps = new Map<string, { id: string; name: string; at: number; w: number; l: number; d: number }>(), list: BotHistory['games'] = [];
    for (const { j, me } of games) {
      const foe = j.a === me ? j.b : j.a, side = j.a === me ? 'A' as const : 'B' as const, f = snaps.get(foe); if (!f || j.a === j.b) continue; const out = j.winner !== 'A' && j.winner !== 'B' ? 'draw' as const : j.winner === side ? 'win' as const : 'loss' as const, k = out === 'win' ? 'w' : out === 'loss' ? 'l' : 'd';
      if (now.has(me)) { const e = exps.get(j.experiment_id) ?? { id: j.experiment_id, name: j.exp, at: j.at, w: 0, l: 0, d: 0 }; e[k]++; exps.set(j.experiment_id, e); }
      if (seen.has(j.spec_key + side)) continue; seen.add(j.spec_key + side);            // the same game played twice is one piece of evidence
      add(now.has(me) ? cur : old, foe, { name: f.name, hash: f.source_hash.slice(0, 7), debug: f.debug === 'debug' }, k, side); if (now.has(me)) list.push({ jobId: j.id, experimentId: j.experiment_id, foe, map: j.map, mapId: j.map_id, side, outcome: out, rounds: j.rounds ?? 0, replay: !!j.replay });
    }
    const outside = new Map<string, Tally>(); let same = true; const files = new Set<string>();
    for (const r of this.db.all('SELECT * FROM outside WHERE project_id=? AND bot=? ORDER BY opponent', project, b.package)) { files.add(r.file); if (r.bot_hash && !b.contentHash.startsWith(r.bot_hash)) same = false; else if (!r.bot_hash) same = false; add(outside, r.opponent, { name: r.opponent, hash: r.opponent_hash ?? '', debug: false }, r.outcome, r.side); }
    const sort = (m: Map<string, Tally>) => [...m.values()].sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
    return { hash: b.contentHash, vs: sort(cur), older: sort(old), experiments: [...exps.values()].sort((x, y) => y.at - x.at), games: list.slice(0, 2000), outside: outside.size ? { files: [...files], sameBuild: same, vs: sort(outside) } : null };
  }

  /** Results that were not played by this app. Kept apart from its own and never part of a ranking. */
  readOutside(project: string, file: string, text: string): number {
    const h = sha(text); if (this.db.get('SELECT 1 FROM outside WHERE project_id=? AND file=? AND file_hash=?', project, file, h)) return 0;
    const rows = parseCsv(text), n: OutsideRow[] = [], bad = (i: number, w: string): never => { throw new Error(`${file}, line ${i + 2}: ${w}`); };
    rows.forEach((r, i) => { const out = ({ w: 'w', win: 'w', l: 'l', loss: 'l', d: 'd', draw: 'd' } as Record<string, 'w' | 'l' | 'd'>)[(r.result ?? '').trim().toLowerCase()]; if (!r.bot || !r.opponent || !r.map) bad(i, 'bot, opponent and map are needed'); if (r.side !== 'A' && r.side !== 'B') bad(i, 'side has to be A or B'); if (!out) bad(i, `"${r.result}" is not a result. Use W, L or D.`); n.push({ bot: r.bot, botHash: hex(r.bot_hash), opponent: r.opponent, opponentHash: hex(r.opponent_hash), map: r.map, side: r.side as 'A' | 'B', outcome: out, rounds: /^\d{1,6}$/.test(r.rounds ?? '') ? Number(r.rounds) : null }); });
    const seen = new Set<string>(), one = n.filter(x => { const k = [x.bot, x.botHash, x.opponent, x.opponentHash, x.map, x.side].join('|'); return seen.has(k) ? false : (seen.add(k), true); });
    this.db.tx(() => { this.db.run('DELETE FROM outside WHERE project_id=? AND file=?', project, file); for (const x of one) this.db.insert('outside', { project_id: project, file, file_hash: h, bot: x.bot, bot_hash: x.botHash, opponent: x.opponent, opponent_hash: x.opponentHash, map: x.map, side: x.side, outcome: x.outcome, rounds: x.rounds }); }); return one.length;
  }
}
const hex = (s?: string) => s && /^[0-9a-f]{7,64}$/i.test(s.trim()) ? s.trim().toLowerCase() : null;
function add(m: Map<string, Tally>, key: string, o: { name: string; hash: string; debug: boolean }, k: 'w' | 'l' | 'd', side: 'A' | 'B') { const t = m.get(key) ?? { key, ...o, w: 0, l: 0, d: 0, sideA: [0, 0], sideB: [0, 0] }; t[k]++; const s = side === 'A' ? t.sideA : t.sideB; s[1]++; if (k === 'w') s[0]++; m.set(key, t); }
/** a small CSV reader: quotes, commas and line breaks inside quotes */
export function parseCsv(t: string): Record<string, string>[] {
  const rows: string[][] = [[]]; let cell = '', q = false; const s = t.replace(/^\uFEFF/, ''); if (s.length > 40e6) throw new Error('This file is too large');
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { rows.at(-1)!.push(cell); cell = ''; } else if (c === '\n') { rows.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += c; }
  rows.at(-1)!.push(cell.replace(/\r$/, '')); const [h, ...b] = rows.filter(r => r.length > 1 || r[0]); return h ? b.map(r => Object.fromEntries(h.map((k, i) => [k.trim().toLowerCase(), r[i] ?? '']))) : [];
}
