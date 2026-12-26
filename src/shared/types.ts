/** Types shared by the main process, the preload bridge and the renderer. No Node or DOM imports here. */

import type { ReplayDoc } from './replay/types';
import type { Trace } from './replay/trace';
import type { Standing, Suite } from './bench';

export type Side = 'A' | 'B';
export type DebugStatus = 'debug' | 'competition' | 'unknown';
export type Mode = 'quick' | 'head2head' | 'compare' | 'roundrobin' | 'calibration' | 'parity' | 'rerun';
export type RunOrder = 'interleave' | 'by-map' | 'by-opponent';
export type Retention = 'all' | 'changed' | 'none';
export type Purpose = 'tuning' | 'holdout';

/** A bot as found in a project right now. Not frozen. */
export interface BotEntry {
  id: string;                    // stable: hash of kind + root + package
  package: string;               // what the engine is told to load
  displayName: string;
  label: string | null;          // user text
  kind: 'source' | 'classes' | 'imported' | 'saved';
  root: string;                  // source or class root, relative to the project when inside it
  absRoot: string;
  language: 'java' | 'scala' | 'python' | 'classes';
  debug: DebugStatus;
  debugReason: string;           // why we think so: a flag in the source, the user, or nothing
  contentHash: string;           // of the package folder as it is now
  files: number;
  modified: number;
  snapshotId: string | null;     // imported bots are frozen already
  problems: string[];
  info?: BotInfo;
}

export interface MapEntry {
  id: string;                    // content hash
  name: string;                  // the exact name the engine needs
  width: number; height: number;
  symmetry: 'rotation' | 'horizontal' | 'vertical' | 'unknown';
  seed: number | null;           // stored in the map file; the engine has no other seed setting
  source: string;                // "built in", or folder relative to the project
  sourceKind: 'builtin' | 'project' | 'imported' | 'demo';
  duplicateName: boolean;
  tags: string[];
  /** one char per tile, row 0 first: . floor, # wall, d dirt, m cheese mine, a / b start of team A / B, c cat */
  grid: string | null;
  mines: number; walls: number; dirt: number;
  problem: string | null;
}

export interface EngineProfile {
  season: string;
  engineVersion: string;
  clientVersion: string | null;
  /** 'gradle' = asked the project's own Gradle task; 'static' = read from files without running them */
  origin: 'gradle' | 'static' | 'demo';
  javaHome: string; javaVersion: string;
  classpath: string[];
  mainClass: string;
  jvmArgs: string[];
  programArgs: string[];
  engineHash: string;            // hash over classpath jar contents, jvm flags and java version
  notes: string[];
}

export interface ProjectInfo {
  id: string; path: string; name: string;
  season: string | null; engineVersion: string | null; clientVersion: string | null;
  supported: boolean; message: string;
  trusted: boolean;
  isDemo: boolean;
  viewerPath: string | null;
  profile: EngineProfile | null;
  problems: { code: string; text: string; fix: string }[];
  git: { commit: string; dirty: boolean | null } | null;
}

export interface PlanInput {
  mode: Mode;
  name: string;
  baselines: string[]; candidates: string[]; opponents: string[];
  maps: string[];
  sides: Side[];
  order: RunOrder;
  workers: number;
  retention: Retention;
  purpose: Purpose;
  changeSummary: string;
  reuse: boolean;                // use an earlier result of the very same game instead of playing it again
  stages?: number[];             // calibration only: worker counts, one after the other
  only?: string[];               // play just these matchups: opponent, map and side joined with a bar
  suite?: string;                // a benchmark: opponents, maps, sides and purpose come from it, and earlier results are always reused
}

export interface PlannedJob {
  seq: number;
  subject: string; opponent: string;
  version: 'baseline' | 'candidate' | null;
  mapId: string; side: Side;     // side of the subject
  a: string; b: string;
  pairKey: string;
  stage: number;
}

export interface Issue { level: 'error' | 'warning' | 'info'; code: string; text: string; fix?: string }

export interface PlanPreview {
  games: number; pairs: number; maps: number; opponents: number; versions: number;
  sides: Side[]; seedSettings: number; workers: number;
  diskBytes: number; diskBasis: string;
  etaSeconds: number | null; etaBasis: string;
  reused: number;                // games answered by an earlier identical one
  starts: number;                // engine starts this will cost: games - reused
  issues: Issue[];
  schedule: ScheduleRow[];
}
export interface ScheduleRow { seq: number; a: string; b: string; map: string; mapId: string; side: Side; version: string; opponent: string; pair: string; reused: boolean; stage: number }

export type JobStatus = 'pending' | 'running' | 'done' | 'error' | 'timeout' | 'cancelled' | 'interrupted';
export type Outcome = 'win' | 'loss' | 'draw';

export interface GameRow {
  jobId: string; experimentId: string; seq: number;
  subject: string; subjectName: string; version: 'baseline' | 'candidate' | null;
  opponent: string; opponentName: string;
  mapId: string; mapName: string; side: Side; pairKey: string;
  status: JobStatus; outcome: Outcome | null;       // from the subject's point of view
  rounds: number | null; reason: string | null;
  seconds: number | null; attempts: number; retries: number; reused: boolean;
  replay: boolean; error: string | null;
  debugA: DebugStatus; debugB: DebugStatus;
}

export interface WorkerView {
  slot: number;
  state: 'idle' | 'starting' | 'running' | 'finishing';
  jobId: string | null; experimentId: string | null; attemptId: string | null;
  map: string | null; mapId: string | null;
  botA: string | null; botB: string | null; version: 'baseline' | 'candidate' | null; subjectSide: Side | null; opponent: string | null;
  pid: number | null; startedAt: number | null; round: number | null;
}

export interface QueueRow { jobId: string; seq: number; map: string; mapId: string; opponent: string; subject: string; version: 'baseline' | 'candidate' | null; side: Side; status: JobStatus; worker: number | null; outcome: Outcome | null; rounds: number | null; error: string | null; priority: number }

export interface RunnerState {
  experimentId: string | null; experimentName: string; experimentStatus: string;
  prepare: string | null;        // what is being frozen or compiled
  total: number; done: number; running: number; pending: number; errors: number; cancelled: number; reused: number;
  starts: number; approved: number;
  startedAt: number | null; activeSeconds: number; gamesPerMinute: number | null; etaSeconds: number | null;
  paused: boolean; draining: boolean; pauseReason: string | null;
  workers: WorkerView[]; workerTarget: number;
  diskFree: number | null;
  isDemo: boolean;
  liveBoard: boolean;            // false: the engine is not streamed, thumbnails are static maps
  queuedExperiments: number;
}

export interface ExperimentRow {
  id: string; name: string; mode: Mode; purpose: Purpose; status: string; createdAt: number; endedAt: number | null;
  games: number; done: number; errors: number; approved: number; starts: number;
  baselines: string[]; candidates: string[]; opponents: string[]; maps: number; sides: Side[];
  isDemo: boolean; delta: number | null; changeSummary: string; engineVersion: string;
  /** how long games of it were running, pauses and the time with the app closed left out; null when nothing was measured */
  tookSeconds: number | null;
}

export interface Settings {
  workers: number; heapMb: number; timeoutMinutes: number; minFreeGb: number;
  retention: Retention; belowNormal: boolean; javaHome: string; viewerPath: string;
  robotOutput: boolean; indicators: boolean; runner: 'direct' | 'gradle';
  author: string; density: 'comfortable' | 'compact'; reducedMotion: boolean;
  mapView: 'grid' | 'list'; runsView: 'tiles' | 'table';
}

export interface MetricValue { value: number | null; note?: string }
export interface ReplayMetrics {
  rounds: number;
  teams: { name: string; package: string }[];
  /** checkpoints[round][metric] = [team A, team B]; null = not in this replay */
  checkpoints: { round: number; values: Record<string, [number | null, number | null]> }[];
  firstContact: number | null;
  series: { round: number[]; delivered: [number[], number[]]; units: [number[], number[]] };
}

export interface PairSide { row: GameRow; metrics: ReplayMetrics | null; metricsError: string | null; attemptId: string | null; notes: string; bookmarks: { round: number; text: string }[]; pid: number | null; dir: string | null; startedAt: number | null }
export interface PairDetail { baseline: PairSide | null; candidate: PairSide | null; buildDiff: { path: string; change: 'added' | 'removed' | 'changed'; lines: string }[] | null; buildDiffNote: string; inRegression: boolean; viewer: string | null; rerunBlocked: string | null }

export interface Group { id: string; kind: 'maps' | 'opponents'; name: string; members: string[]; holdout: boolean }
export interface Preset { id: string; name: string; input: PlanInput; createdAt: number }
export interface StorageUse { runs: number; snapshots: number; database: number; opened: number; derived: number; total: number; path: string; items: { id: string; kind: 'experiment' | 'snapshot'; name: string; bytes: number; createdAt: number; inUse: string | null }[] }
export interface MachineInfo { cpu: string; logical: number; physicalGuess: number; memoryGb: number; platform: string; suggestedWorkers: number; maxWorkers: number; why: string }
export interface CalibrationRow { workers: number; games: number; gamesPerMinute: number; failures: number; peakMemoryMb: number | null; uiLagMs: number | null; createdAt: number }

// ---- the version tree

export type BuildKind = 'clean' | 'debug';
export interface Lane { id: string; name: string; color: string; pos: number }
export interface SavedBuild { id: string; botId: string; kind: BuildKind; package: string; hash: string; files: number; bytes: number; origin: string; commit: string | null; savedAt: number; problem: string | null; compiled: boolean }
export type ParentState = 'known' | 'unknown' | 'original';
export interface Version { id: string; name: string; laneId: string | null; parentId: string | null; parentState: ParentState; draft: { folder: string; exists: boolean } | null; author: string; date: string; notes: string; collapsed: boolean; best: boolean; builds: SavedBuild[]; createdAt: number }
/** where a bot of the open project stands on the lanes page. Keys are bot ids. Nothing is copied or frozen by this. */
export interface Place { laneId: string | null; parent: string | null; original: boolean; order?: number }
/** a game played by the app, or a file that was brought in by hand */
export type ReplayRef = { job: string; import?: undefined } | { import: string; job?: undefined };
export interface Mark { id: string; digest: string; round: number; unit: number | null; text: string; tags: string[]; at: number }
export interface ImportedReplay { digest: string; name: string; map: string; a: string; b: string; winner: string | null; rounds: number; importedAt: number; missing: boolean }
export interface OpenReplay { ref: ReplayRef; doc: ReplayDoc; trace: Trace | null; traceNotes: string[]; warnings: string[]; names: [string, string]; hashes: [string, string]; mine: Side | null; debug: [boolean, boolean]; experimentId: string | null; engine: string; marks: Mark[]; notes: string; tags: string[] }
export interface BotInfo { notes: string; hidden: boolean; owner: 'mine' | 'reference' | null; family: string | null }
/** results against one exact build: wins and games by starting side */
export interface Tally { key: string; name: string; hash: string; debug: boolean; w: number; l: number; d: number; sideA: [number, number]; sideB: [number, number] }
export interface OutsideRow { bot: string; botHash: string | null; opponent: string; opponentHash: string | null; map: string; side: Side; outcome: 'w' | 'l' | 'd'; rounds: number | null }
export interface BotHistory { hash: string; vs: Tally[]; older: Tally[]; experiments: { id: string; name: string; at: number; w: number; l: number; d: number }[]; games: { jobId: string; experimentId: string; foe: string; map: string; mapId: string; side: Side; outcome: Outcome; rounds: number; replay: boolean }[]; outside: { files: string[]; sameBuild: boolean; vs: Tally[] } | null }
export interface Tree { lanes: Lane[]; versions: Version[]; places?: Record<string, Place> }
export type ParentChoice = { state: 'known'; id: string } | { state: 'unknown' } | { state: 'original' };
export interface VersionMeta { name: string; laneId: string | null; parent: ParentChoice; author: string; date: string; notes: string }
export interface FoundBuild { index: number; package: string; name: string; suggested: BuildKind; reason: string; files: number; problem: string | null }
export interface ImportSet { token: string; from: string; found: FoundBuild[]; meta: { name: string; author: string; date: string; notes: string; lane: string; parent: string } | null }
/** where the files of a build come from: a bot in the open project, an import, or the working copy of a fork */
export type BuildSource = { from: 'project'; botId: string; kind: BuildKind } | { from: 'import'; token: string; index: number; kind: BuildKind };
export interface VersionFile { path: string; bytes: number; text: boolean }
export interface VersionDiff { parent: string | null; note: string; files: { path: string; change: 'added' | 'removed' | 'changed'; lines: string }[] }
export interface VersionResults {
  total: { w: number; l: number; d: number; n: number };
  experiments: { id: string; name: string; createdAt: number; role: 'baseline' | 'candidate' | 'bot' | 'opponent'; kind: BuildKind; w: number; l: number; d: number; failed: number; against: string[]; isDemo: boolean }[];
  games: { jobId: string; experimentId: string; mapId: string; map: string; against: string; side: Side; outcome: Outcome; rounds: number; replay: boolean; kind: BuildKind; isDemo: boolean }[];
}
export interface VersionExport { file: string; files: { name: string; bytes: number }[]; info: string }
export interface Leaderboard { suite: Suite; rows: Standing[]; champions: { snapshot: string | null; name: string | null; note: string; at: number }[]; engineMatches: boolean; duels: { a: string; b: string; w: number; l: number; d: number }[] }
/** how busy the PC is. Shares are of the whole PC, 0 to 100. Null means that the system did not say. */
export interface PcUse { cpu: number | null; cores: number; model: string; memory: { used: number; total: number }; games: { processes: number; cpu: number | null; memory: number; read: number; written: number; gpu: number | null } | null; app: { cpu: number; memory: number }; disk: { read: number; written: number; active: number | null } | null; gpu: { use: number; memory: number | null; name: string | null } | null; waiting: boolean; note: string }
/** a game found by the code on the stamp */
export interface FoundReplay { ref: ReplayRef; experiment: string | null; digest: string; map: string; a: string; b: string; rounds: number }
/** one game that was played again without any change, and where the two went apart */
export interface Repeat { map: string; mapId: string; side: Side; bot: string; foe: string; a: { job: string; winner: string; rounds: number }; b: { job: string; winner: string; rounds: number }; same: boolean; round: number | null; what: string }
