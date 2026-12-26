import type { EngineProfile, MapEntry, ReplayMetrics } from '../../shared/types';
import type { MapData } from './bc26-files';
import type { ReplayDoc, Rules } from '../../shared/replay/types';

export interface LaunchSpec {
  attemptId: string; dir: string;              // private folder of this attempt
  profile: EngineProfile;                      // frozen: classpath points into the app data folder
  a: { package: string; classes: string }; b: { package: string; classes: string };
  map: { name: string; dir: string; id: string };
  heapMb: number; indicators: boolean; robotOutput: boolean;
}
export interface Launch { runtime: 'java' | 'demo'; file: string; args: string[]; cwd: string }
export type Collected = { ok: true; winner: 'A' | 'B' | null; rounds: number; reason: string; replay: string; digest?: string } | { ok: false; error: string; detail: string };
export interface Season {
  id: string; label: string; replayExt: string; mapExt: string; enabled: boolean;
  seed: { supported: boolean; why: string };
  readMap(b: Uint8Array): MapData;
  metrics(b: Uint8Array): ReplayMetrics;
  /** the whole game, for the viewer; seasons without it only have results and metrics */
  decode?(b: Uint8Array): ReplayDoc;
  rules?: Rules;
  launch(s: LaunchSpec): Launch;
  /** reads what the engine left behind; must not throw for damaged files */
  collect(dir: string, expect: { a: string; b: string; map: string; mapFile?: string }): Collected;
}
export type { MapEntry };
