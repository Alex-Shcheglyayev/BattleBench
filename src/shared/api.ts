import type { Flag, Limits } from './replay/flags';
import type { Suite, SuiteSize } from './bench';
import type { GameFacts } from './replay/facts';
import type { BotGame } from './weak';
import type { FoundReplay, Repeat, PcUse, Leaderboard, Purpose, ImportedReplay, Mark, OpenReplay, ReplayRef, BotHistory, Place, BotEntry, CalibrationRow, ExperimentRow, GameRow, Group, MachineInfo, MapEntry, PairDetail, PlanInput, PlanPreview, Preset, ProjectInfo, QueueRow, RunnerState, Settings, StorageUse, DebugStatus, Side, Tree, VersionMeta, BuildSource, ImportSet, VersionFile, VersionDiff, VersionResults, VersionExport } from './types';

export interface Boot { version: string; platform: string; dataDir: string; settings: Settings; machine: MachineInfo; project: ProjectInfo | null; recovered: { adopted: number; finished: number; interrupted: number } | null }
export interface ResultsData { experiment: ExperimentRow; rows: GameRow[]; snapshots: { id: string; name: string; package: string; hash: string; debug: DebugStatus; origin: string; createdAt: number; commit: string | null; dirty: boolean | null; available: boolean }[]; engine: { version: string; java: string; hash: string; origin: string } | null; retries: number; message: string | null; holdoutMaps: string[]; parity: { match: boolean; lines: string[] } | null; mapGroups: Group[] }
export interface RegressionRow { key: string; opponentBot: string; opponent: string; mapId: string; map: string; side: Side; addedAt: number }
export interface ExportOptions { format: 'csv' | 'tsv' | 'json' | 'discord' | 'replays'; baseline: string | null; candidate: string | null; modelName: string; author: string; version: string; weaknesses: string; anonymous: boolean; keepPaths: boolean; jobs: string[] }
export interface ExportPreview { files: { name: string; bytes: number; text: string | null }[]; warnings: string[]; redacted: number }

/** Every call the renderer can make. The main process checks each argument again (src/main/contract.ts). */
export interface Api {
  boot(): Boot;
  chooseProject(): ProjectInfo | null;
  openProject(path: string): ProjectInfo;
  openDemo(): ProjectInfo;
  refreshProject(): ProjectInfo | null;
  recentProjects(): { path: string; season: string | null }[];
  trustProject(trusted: boolean): ProjectInfo;
  checkEngine(o: { gradle: boolean; online: boolean }): { project: ProjectInfo; error: string | null; needsDownload: boolean; log: string };
  bots(): BotEntry[];
  labelBot(o: { id: string; label: string | null; debug: DebugStatus | null }): void;
  importBot(o: { trusted: boolean }): BotEntry | null;
  maps(): MapEntry[];
  importMaps(): number;
  tagMap(o: { id: string; tags: string[] }): void;
  groups(): Group[];
  saveGroup(g: { id: string | null; kind: 'maps' | 'opponents'; name: string; members: string[]; holdout: boolean }): Group[];
  deleteGroup(id: string): Group[];
  presets(): Preset[];
  savePreset(o: { name: string; input: PlanInput }): Preset[];
  deletePreset(id: string): Preset[];
  suites(): Suite[];
  /** freezes opponents, maps and engine. Starts no game. */
  createSuite(o: { name: string; size: SuiteSize; purpose: Purpose; opponents: string[]; maps: string[]; sides: Side[]; selectionSeed: string; plan: { baseline: string; candidate: string } | null; clonedFrom: string | null; margin: number }): string;
  editSuite(o: { id: string; name?: string; hidden?: boolean }): Suite[];
  leaderboard(suite: string): Leaderboard;
  pinChampion(o: { snapshot: string | null; note: string }): void;
  /** maps that a new suite of this purpose may use, and why the others may not */
  suiteMaps(o: { purpose: Purpose }): { ok: string[]; out: { name: string; why: string }[] };
  preview(p: PlanInput): PlanPreview;
  start(o: { plan: PlanInput; games: number; starts: number }): string;
  runner(): RunnerState;
  queue(experimentId: string): QueueRow[];
  control(o: { action: 'pause' | 'resume' | 'drain' | 'cancelPending' | 'stopAll'; experimentId: string }): void;
  cancelJob(jobId: string): void;
  prioritize(jobIds: string[]): void;
  retry(o: { jobs: string[]; starts: number }): number;
  setWorkers(n: number): Settings;
  logs(jobId: string): { attempts: { n: number; kind: string; state: string; exitCode: number | null; error: string | null; startedAt: number; seconds: number | null; pid: number | null; stdout: string; stderr: string }[]; dir: string | null; diagnostics: string };
  openFolder(jobId: string): void;
  experiments(): ExperimentRow[];
  results(id: string): ResultsData;
  renameExperiment(o: { id: string; name: string }): void;
  deleteExperiment(id: string): void;
  pair(o: { baseline: string | null; candidate: string | null }): PairDetail;
  review(o: { jobId: string; notes: string; bookmarks: { round: number; text: string }[] }): void;
  /** the whole game, decoded */
  openReplay(r: ReplayRef): OpenReplay;
  replayFlags(o: { ref: ReplayRef; limits: Limits }): Flag[];
  /** patterns and plain signs of one game, for the loss report */
  studyReplay(o: { ref: ReplayRef; limits: Limits }): { flags: Flag[]; facts: GameFacts };
  /** games whose fingerprint starts with the code on the stamp */
  findReplay(code: string): FoundReplay[];
  botGames(botId: string): BotGame[];
  importReplays(): string[];
  importedReplays(): ImportedReplay[];
  removeReplay(digest: string): ImportedReplay[];
  /** puts a replay file back that belongs to a result whose own file is gone */
  relinkReplay(jobId: string): boolean;
  attachTrace(r: ReplayRef): boolean;
  saveMark(m: { id: string | null; digest: string; round: number; unit: number | null; text: string; tags: string[] }): Mark[];
  deleteMark(id: string): Mark[];
  saveReplayNote(o: { digest: string; notes: string; tags: string[] }): void;
  saveText(o: { name: string; text: string }): string | null;
  clearDerived(): StorageUse;
  revealReplay(jobId: string): void;
  copyReplayPath(jobId: string): void;
  openViewer(): { ok: boolean; message: string };
  /** the pictures of the official client, read from the user's own copy; null when there is none */
  clientArt(): Record<string, Uint8Array> | null;
  /** how busy the PC is, and how much of that are the games. Measured only while this is asked for. */
  pcUse(): PcUse;
  rerunPair(o: { jobs: string[]; starts: number }): string;
  /** plays the same frozen games once more, to see how much changes without any change */
  repeatGames(o: { jobs: string[]; starts: number }): string;
  repeats(experimentId: string): Repeat[];
  regression(): RegressionRow[];
  addRegression(jobId: string): RegressionRow[];
  removeRegression(key: string): RegressionRow[];
  exportPreview(o: { id: string; options: ExportOptions }): ExportPreview;
  exportSave(o: { id: string; options: ExportOptions }): string | null;
  copyText(text: string): void;
  settings(): Settings;
  saveSettings(s: Partial<Settings>): Settings;
  pickJava(): Settings | null;
  pickViewer(): Settings | null;
  storage(): StorageUse;
  cleanup(ids: string[]): StorageUse;
  calibrations(): CalibrationRow[];

  // the version tree
  tree(): Tree;
  saveLane(o: { id: string | null; name: string; color: string }): Tree;
  moveLane(o: { id: string; by: number }): Tree;
  deleteLane(id: string): Tree;
  placeBot(o: { id: string; place: Place | null }): Tree;
  /** puts these bots into a lane in this order; null is the place on top, 'tray' takes them off the board */
  arrange(o: { to: string | null; ids: string[] }): Tree;
  botInfo(o: { id: string; notes?: string; hidden?: boolean; owner?: 'mine' | 'reference' | null; family?: string | null }): void;
  botHistory(id: string): BotHistory;
  importResults(): number;
  saveVersion(o: { meta: VersionMeta; builds: BuildSource[] }): string;
  saveMany(botIds: string[]): number;
  addBuild(o: { versionId: string; build: BuildSource }): void;
  updateVersion(o: { id: string; meta: Partial<VersionMeta>; collapsed?: boolean }): Tree;
  setBest(id: string | null): Tree;
  deleteVersion(id: string): Tree;
  importVersion(o: { zip: boolean }): ImportSet | null;
  forkCopy(o: { from: string; name: string; laneId: string | null; author: string; notes: string }): { id: string; folder: string } | null;
  readDraft(id: string): ImportSet;
  saveDraft(o: { id: string; builds: BuildSource[]; date: string; notes: string }): void;
  openDraft(id: string): void;
  versionFiles(buildId: string): VersionFile[];
  versionFile(o: { buildId: string; path: string }): string;
  versionDiff(o: { buildId: string; against: string | null }): VersionDiff;
  versionResults(id: string): VersionResults;
  restoreVersion(o: { id: string; builds: string[] }): string | null;
  versionExportPreview(o: { id: string; builds: string[]; notes: boolean }): VersionExport;
  versionExportSave(o: { id: string; builds: string[]; notes: boolean }): string | null;
}
export type ApiName = keyof Api;
export type ApiArg<K extends ApiName> = Parameters<Api[K]> extends [infer A] ? A : undefined;
export type ApiRet<K extends ApiName> = ReturnType<Api[K]>;
export interface Bridge { invoke<K extends ApiName>(name: K, ...arg: Parameters<Api[K]>): Promise<ApiRet<K>>; on(cb: (e: { type: 'state' | 'results' | 'project' }) => void): () => void }
