import { z } from 'zod';
import type { ApiName } from '../shared/api';

/** The only things the renderer may ask for, with the shape every argument must have. Unknown names and extra fields are refused. */
const id = z.string().regex(/^[\w-]{1,64}$/), text = (n: number) => z.string().max(n), none = z.undefined(), side = z.enum(['A', 'B']), debug = z.enum(['debug', 'competition', 'unknown']), ids = z.array(id).max(20000), job = id;
export const planSchema = z.strictObject({
  mode: z.enum(['quick', 'head2head', 'compare', 'roundrobin', 'calibration', 'parity', 'rerun']), name: text(120),
  baselines: ids, candidates: ids, opponents: ids, maps: ids, sides: z.array(side).max(2), order: z.enum(['interleave', 'by-map', 'by-opponent']),
  workers: z.int().min(1).max(256), retention: z.enum(['all', 'changed', 'none']), purpose: z.enum(['tuning', 'holdout']), changeSummary: text(2000), reuse: z.boolean(),
  stages: z.array(z.int().min(1).max(256)).max(8).optional(), only: z.array(text(200)).max(20000).optional(), suite: id.optional(),
});
const settings = z.strictObject({
  workers: z.int().min(1).max(256), heapMb: z.int().min(512).max(32768), timeoutMinutes: z.number().min(0.01).max(240), minFreeGb: z.number().min(0).max(500), retention: z.enum(['all', 'changed', 'none']), belowNormal: z.boolean(),
  robotOutput: z.boolean(), indicators: z.boolean(), runner: z.enum(['direct', 'gradle']), author: text(80), density: z.enum(['comfortable', 'compact']), reducedMotion: z.boolean(), mapView: z.enum(['grid', 'list']), runsView: z.enum(['tiles', 'table']), javaHome: z.literal(''), viewerPath: z.literal(''),     // paths only come from the system's own file dialog; the window may just clear them
}).partial();
const exportOptions = z.strictObject({ format: z.enum(['csv', 'tsv', 'json', 'discord', 'replays']), baseline: id.nullable(), candidate: id.nullable(), modelName: text(80), author: text(80), version: text(80), weaknesses: text(1000), anonymous: z.boolean(), keepPaths: z.boolean(), jobs: ids });
const date = z.string().regex(/^\d{4}-\d\d-\d\d$/), kind = z.enum(['clean', 'debug']), color = z.enum(['green', 'lime', 'gold', 'orange', 'red', 'blue', 'violet', 'grey']), laneId = id.nullable();
const parent = z.discriminatedUnion('state', [z.strictObject({ state: z.literal('known'), id }), z.strictObject({ state: z.literal('unknown') }), z.strictObject({ state: z.literal('original') })]);
const meta = z.strictObject({ name: text(80).min(1), laneId, parent, author: text(80), date, notes: text(20000) }), source = z.discriminatedUnion('from', [z.strictObject({ from: z.literal('project'), botId: id, kind }), z.strictObject({ from: z.literal('import'), token: id, index: z.int().min(0).max(10000), kind })]), builds = z.array(source).min(1).max(2), buildIds = z.array(id).min(1).max(2);
/** battlebench.json in the project folder: names and lanes somebody wrote down for the bots in there. Read, never written. */
export const notesSchema = z.object({ lanes: z.array(z.object({ name: text(40).min(1), color })).max(24).default([]), bots: z.array(z.object({ package: text(200).min(1), label: text(80).optional(), lane: text(40).optional(), builtOn: text(200).optional(), original: z.boolean().optional(), hidden: z.boolean().optional(), owner: z.enum(['mine', 'reference']).optional(), notes: text(20000).optional() })).max(500).default([]), results: z.array(text(200)).max(20).default([]) });
const limits = z.record(text(40), z.record(text(40), z.number().min(0).max(100000)));
const digest = z.string().regex(/^[0-9a-f]{64}$/), ref = z.union([z.strictObject({ job: id }), z.strictObject({ import: digest })]);
export const contract: Record<ApiName, z.ZodType> = {
  boot: none, chooseProject: none, openProject: text(1000), openDemo: none, refreshProject: none, recentProjects: none, trustProject: z.boolean(), checkEngine: z.strictObject({ gradle: z.boolean(), online: z.boolean() }),
  bots: none, labelBot: z.strictObject({ id, label: text(80).nullable(), debug: debug.nullable() }), importBot: z.strictObject({ trusted: z.literal(true) }),
  maps: none, importMaps: none, tagMap: z.strictObject({ id, tags: z.array(text(40)).max(20) }),
  groups: none, saveGroup: z.strictObject({ id: id.nullable(), kind: z.enum(['maps', 'opponents']), name: text(60).min(1), members: ids, holdout: z.boolean() }), deleteGroup: id,
  presets: none, savePreset: z.strictObject({ name: text(60).min(1), input: planSchema }), deletePreset: id,
  suites: none, createSuite: z.strictObject({ name: text(80).min(1), size: z.enum(['quick', 'standard', 'extended', 'broad', 'custom']), purpose: z.enum(['tuning', 'holdout']), opponents: ids.min(1).max(20), maps: ids.min(1).max(2000), sides: z.array(side).min(1).max(2), selectionSeed: text(80), plan: z.strictObject({ baseline: id, candidate: id }).nullable(), clonedFrom: id.nullable(), margin: z.number().min(0).max(20) }), editSuite: z.strictObject({ id, name: text(80).min(1).optional(), hidden: z.boolean().optional() }), leaderboard: id, pinChampion: z.strictObject({ snapshot: id.nullable(), note: text(500) }), suiteMaps: z.strictObject({ purpose: z.enum(['tuning', 'holdout']) }),
  preview: planSchema, start: z.strictObject({ plan: planSchema, games: z.int().min(1).max(200000), starts: z.int().min(0).max(200000) }),
  runner: none, queue: id, control: z.strictObject({ action: z.enum(['pause', 'resume', 'drain', 'cancelPending', 'stopAll']), experimentId: id }), cancelJob: job, prioritize: ids, retry: z.strictObject({ jobs: ids.min(1), starts: z.int().min(1) }), setWorkers: z.int().min(1).max(256),
  logs: job, openFolder: job, experiments: none, results: id, renameExperiment: z.strictObject({ id, name: text(120).min(1) }), deleteExperiment: id,
  pair: z.strictObject({ baseline: job.nullable(), candidate: job.nullable() }), review: z.strictObject({ jobId: job, notes: text(20000), bookmarks: z.array(z.strictObject({ round: z.int().min(0).max(100000), text: text(300) })).max(200) }),
  openReplay: ref, replayFlags: z.strictObject({ ref, limits }), studyReplay: z.strictObject({ ref, limits }), findReplay: z.string().regex(/^[0-9a-fA-F]{4,64}$/), botGames: id, importReplays: none, importedReplays: none, removeReplay: digest, relinkReplay: job, attachTrace: ref,
  saveMark: z.strictObject({ id: id.nullable(), digest, round: z.int().min(0).max(100000), unit: z.int().min(0).max(1000000).nullable(), text: text(2000), tags: z.array(text(40)).max(20) }), deleteMark: id, saveReplayNote: z.strictObject({ digest, notes: text(20000), tags: z.array(text(40)).max(20) }), saveText: z.strictObject({ name: z.string().regex(/^[\w. -]{1,120}\.(md|json|csv|txt)$/), text: text(5000000) }), clearDerived: none,
  revealReplay: job, copyReplayPath: job, openViewer: none, clientArt: none, pcUse: none, rerunPair: z.strictObject({ jobs: ids.min(1).max(2), starts: z.int().min(1).max(2) }), repeatGames: z.strictObject({ jobs: ids.min(1).max(200), starts: z.int().min(1).max(200) }), repeats: id, regression: none, addRegression: job, removeRegression: text(300),
  exportPreview: z.strictObject({ id, options: exportOptions }), exportSave: z.strictObject({ id, options: exportOptions }), copyText: text(1000000),
  settings: none, saveSettings: settings, pickJava: none, pickViewer: none, storage: none, cleanup: ids, calibrations: none,
  tree: none, saveLane: z.strictObject({ id: laneId, name: text(40).min(1), color }), moveLane: z.strictObject({ id, by: z.int().min(-50).max(50) }), deleteLane: id, placeBot: z.strictObject({ id, place: z.strictObject({ laneId, parent: id.nullable(), original: z.boolean(), order: z.int().min(0).max(10000).optional() }).nullable() }), arrange: z.strictObject({ to: id.nullable(), ids: ids.max(500) }),
  botInfo: z.strictObject({ id, notes: text(20000).optional(), hidden: z.boolean().optional(), owner: z.enum(['mine', 'reference']).nullable().optional(), family: text(80).nullable().optional() }), botHistory: id, importResults: none,
  saveVersion: z.strictObject({ meta, builds }), saveMany: z.array(id).min(1).max(200), addBuild: z.strictObject({ versionId: id, build: source }), updateVersion: z.strictObject({ id, meta: meta.partial(), collapsed: z.boolean().optional() }), setBest: id.nullable(), deleteVersion: id,
  importVersion: z.strictObject({ zip: z.boolean() }), forkCopy: z.strictObject({ from: id, name: text(80).min(1), laneId, author: text(80), notes: text(20000) }), readDraft: id, saveDraft: z.strictObject({ id, builds, date, notes: text(20000) }), openDraft: id,
  versionFiles: id, versionFile: z.strictObject({ buildId: id, path: text(500).min(1) }), versionDiff: z.strictObject({ buildId: id, against: id.nullable() }), versionResults: id, restoreVersion: z.strictObject({ id, builds: buildIds }),
  versionExportPreview: z.strictObject({ id, builds: buildIds, notes: z.boolean() }), versionExportSave: z.strictObject({ id, builds: buildIds, notes: z.boolean() }),
};
