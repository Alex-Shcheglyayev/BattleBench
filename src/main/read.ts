import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { season } from './adapters';
import { Index } from '../shared/replay/query';
import { findFlags, type Flag, type Limits } from '../shared/replay/flags';
import { factsOf, type GameFacts } from '../shared/replay/facts';
import { divergence } from '../shared/replay/query';
import { fromFile, fromOutput, mismatch, type Trace } from '../shared/replay/trace';
import type { ReplayDoc } from '../shared/replay/types';

/** The work of the reading thread. Everything here takes files and gives back data. */
export const fileDigest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
export interface Extra { log?: string; trace?: string; engine: string }
function load(id: string, file: string): ReplayDoc { const s = season(id); if (!s?.decode) throw new Error('Games of this kind have no replay that can be shown.'); return s.decode(fs.readFileSync(file)); }
/** a trace from a side file, or from what the bots printed in this very game */
function traceOf(d: ReplayDoc, m: Extra): { trace: Trace | null; traceNotes: string[] } {
  try { const t = m.trace ? fromFile(fs.readFileSync(m.trace, 'utf8')) : m.log && fs.existsSync(m.log) && fs.statSync(m.log).size < 200e6 ? fromOutput(fs.readFileSync(m.log, 'utf8'), d, m.engine) : null; if (!t) return { trace: null, traceNotes: [] }; const bad = mismatch(t, d); if (bad.length) return { trace: null, traceNotes: [`A trace was found but does not belong to this replay. ${bad[0]}`] }; return { trace: t, traceNotes: [...(t.bad ? [`${t.bad} trace records could not be read.`] : []), ...(t.head.dropped ? [`${t.head.dropped} trace records were dropped because there were too many.`] : []), ...(t.head.cut ? ['The engine cut off the output of a team, so the trace ends early.'] : [])] }; }
  catch (e) { return { trace: null, traceNotes: [`The trace could not be read. ${e instanceof Error ? e.message : e}`] }; }
}
export function openFile(id: string, file: string, m: Extra): { doc: ReplayDoc; trace: Trace | null; traceNotes: string[] } { const doc = load(id, file); return { doc, ...traceOf(doc, m) }; }
export function flagsOf(id: string, file: string, m: Extra & { limits: Limits }): Flag[] { const d = load(id, file); return findFlags(d, season(id)!.rules!, new Index(d), m.limits, traceOf(d, m).trace); }
/** everything the loss report wants to know about one game: the patterns and the plain signs */
export interface Study { flags: Flag[]; facts: GameFacts }
export function studyOf(id: string, file: string, m: Extra & { limits: Limits }): Study { const d = load(id, file), R = season(id)!.rules!, ix = new Index(d); return { flags: findFlags(d, R, ix, m.limits, traceOf(d, m).trace), facts: factsOf(d, R, ix) }; }
/** where two games stop being the same, or null when every turn is the same */
export function firstDifference(id: string, a: string, b: string): { round: number; what: string } | null { const x = fs.readFileSync(a), y = fs.readFileSync(b); if (x.equals(y)) return null; const v = divergence(load(id, a), load(id, b)); return v && { round: v.round, what: v.what }; }
export function collectWithDigest(id: string, dir: string, expect: { a: string; b: string; map: string; mapFile?: string }) { const r = season(id)!.collect(dir, expect); return r.ok ? { ...r, digest: fileDigest(fs.readFileSync(r.replay)) } : r; }
