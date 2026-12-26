import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExportOptions, ResultsData } from '../shared/api';
import type { GameRow } from '../shared/types';
import { bootstrap, compare, finished, groupBy, rates } from '../shared/stats';
import { signed } from '../shared/format';

/** Everything that can leave the machine goes through here: names of files and folders of this computer are taken out unless asked for. */
export function redactor(roots: string[], keep: boolean) {
  let hits = 0; const user = os.userInfo().username, home = os.homedir(), list = [...roots, home].filter(x => x.length > 3).flatMap(r => [r, r.replaceAll('\\', '/'), r.replaceAll('\\', '\\\\')]).sort((a, b) => b.length - a.length);
  const f = (s: string) => {
    if (keep) return s; let t = s;
    for (const r of list) t = t.replaceAll(r, '<folder>');
    t = t.replace(/[A-Za-z]:\\+(?:[^\\\s"'<>|,;]+\\+)*[^\\\s"'<>|,;]*/g, '<path>').replace(/(?:\/(?:home|Users|root|mnt|tmp|var)\/)[^\s"'<>|,;]*/g, '<path>');
    if (user.length > 2) t = t.replace(new RegExp(`(?<![A-Za-z0-9])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'gi'), '<user>');
    if (t !== s) hits++; return t;
  };
  return { f, hits: () => hits };
}
export function anonymize(d: ResultsData): (id: string) => string {
  const own = new Map<string, string>(); let k = 0;
  return id => { let n = own.get(id); if (!n) { const v = d.rows.find(r => r.subject === id && r.version)?.version; n = v ? `${v} ${++k}` : `bot ${++k}`; own.set(id, n); } return n; };
}
const cell = (v: unknown, sep: string) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d/.test(s)) s = "'" + s; return s.includes(sep) || /["\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };       // no formulas in a spreadsheet
export function gameTable(d: ResultsData, sep: string, name: (id: string) => string, clean: (s: string) => string): string {
  const head = ['game', 'version', 'subject', 'subject_snapshot', 'opponent', 'opponent_snapshot', 'map', 'map_hash', 'side', 'pair', 'status', 'outcome', 'rounds', 'reason', 'seconds', 'attempts', 'retries', 'reused', 'error'];
  const pair = new Map([...new Set(d.rows.map(r => r.pairKey))].map((k, i) => [k, i + 1]));
  return [head, ...d.rows.map(r => [r.seq + 1, r.version ?? '', name(r.subject), r.subject, name(r.opponent), r.opponent, r.mapName, r.mapId, r.side, pair.get(r.pairKey), r.status, r.outcome ?? '', r.rounds ?? '', r.reason ?? '', r.seconds?.toFixed(1) ?? '', r.attempts, r.retries, r.reused ? 'yes' : 'no', clean((r.error ?? '').split('\n')[0])])].map(l => l.map(c => cell(c, sep)).join(sep)).join('\r\n') + '\r\n';
}
export function manifest(d: ResultsData, name: (id: string) => string, clean: (s: string) => string, anonymous: boolean) {
  return JSON.stringify({ tool: 'Battlebench', format: 1, demo: d.experiment.isDemo, experiment: { name: clean(d.experiment.name), mode: d.experiment.mode, purpose: d.experiment.purpose, created: new Date(d.experiment.createdAt).toISOString(), change: clean(d.experiment.changeSummary), approvedStarts: d.experiment.approved, usedStarts: d.experiment.starts, retries: d.retries },
    engine: d.engine, seeds: 'one per map, stored in the map file', bots: d.snapshots.map(s => ({ name: name(s.id), ...(anonymous ? {} : { package: s.package }), snapshot: s.id, artifactSha256: s.hash, build: s.debug, ...(anonymous ? {} : { gitCommit: s.commit, gitDirty: s.dirty }) })),
    rule: 'A pair counts when both games have an official result. The first valid attempt of a game counts. Draws are not wins.', games: d.rows.map(r => ({ n: r.seq + 1, version: r.version, subject: r.subject, opponent: r.opponent, map: r.mapName, mapHash: r.mapId, side: r.side, status: r.status, outcome: r.outcome, rounds: r.rounds, reason: r.reason, reused: r.reused })) }, null, 1);
}
export function discord(d: ResultsData, o: ExportOptions, name: (id: string) => string, clean: (s: string) => string): string {
  const L: string[] = [], e = d.experiment, list = (x: string[], n = 12) => x.slice(0, n).join(', ') + (x.length > n ? ` and ${x.length - n} more` : ''), maps = (r: GameRow[]) => [...new Set(r.map(g => g.mapName))];
  L.push(`**${o.modelName || clean(e.name)}**${o.version ? ` ${o.version}` : ''}${o.author ? ` by ${o.author}` : ''}${e.isDemo ? ' (DEMO DATA, not real games)' : ''}`);
  if (e.changeSummary) L.push(`Change: ${clean(e.changeSummary)}`);
  const sides = e.sides.length === 2 ? 'both sides' : `side ${e.sides[0]}`;
  if (o.baseline && o.candidate) {
    const c = compare(d.rows, o.baseline, o.candidate), i = bootstrap(c.pairs), opp = [...new Set(c.pairs.map(p => p.opponent))].map(name), ok = c.pairs.filter(p => p.complete);
    L.push(`${name(o.candidate)} against ${name(o.baseline)} (baseline), ${c.complete} matched pairs${c.incomplete ? ` of ${c.planned} planned` : ''}`);
    L.push(`Opponents: ${list(opp)} | Maps: ${c.distinctMaps} (${list(maps(ok.map(p => p.candidate!)), 8)}) | ${sides}${e.purpose === 'holdout' ? ' | HOLDOUT set' : ''}`);
    L.push('```', `baseline   ${c.baseline.w}W ${c.baseline.l}L ${c.baseline.d}D   ${c.baselineRate?.toFixed(1) ?? 'n/a'}%`, `candidate  ${c.candidate.w}W ${c.candidate.l}L ${c.candidate.d}D   ${c.candidateRate?.toFixed(1) ?? 'n/a'}%`, `paired     ${signed(c.delta)}   gained ${c.gained}, lost ${c.lost}`, '```');
    if (i) L.push(`95% interval over maps: ${signed(i.low)} to ${signed(i.high)} (${i.maps} maps, descriptive)`); else L.push(`Only ${c.distinctMaps} maps: a hint, not proof.`);
    const worst = [...groupBy(ok, p => p.opponent)].map(([k, l]) => ({ k: name(k), lost: l.filter(p => p.kind === 'lost').length, r: l.filter(p => p.candidate!.outcome === 'win').length, n: l.length })).sort((a, b) => a.r / a.n - b.r / b.n)[0];
    if (worst) L.push(`Weakest matchup: ${worst.k} (${worst.r}/${worst.n})`);
    const lost = c.pairs.filter(p => p.kind === 'lost'); if (lost.length) L.push(`Now lost: ${list(lost.map(p => `${p.mapName} ${p.side} v ${name(p.opponent)} (game ${p.candidate!.seq + 1}, r${p.candidate!.rounds})`), 5)}`);
  } else for (const [k, l] of groupBy(d.rows.filter(finished), r => r.subject)) { const r = rates(l); L.push(`${name(k)}: ${r.w}W ${r.l}L ${r.d}D (${r.rate?.toFixed(1)}%), ${r.maps} maps, against ${list([...new Set(l.map(g => name(g.opponent)))])}, ${sides}`); }
  if (o.weaknesses) L.push(`Known weaknesses: ${clean(o.weaknesses)}`);
  const bad = d.rows.filter(r => ['error', 'timeout'].includes(r.status)).length; if (bad) L.push(`${bad} games without a result, not counted.`);
  const s = L.join('\n'); return s.length > 1990 ? s.slice(0, 1985) + '\n...' : s;                 // Discord's limit is 2,000 characters
}
export function readReplay(dir: string, ext: string): Uint8Array { return fs.readFileSync(path.join(dir, `match${ext}`)); }
