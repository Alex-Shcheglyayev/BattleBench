import { bc26 } from './bc26';
import { demo } from './demo';
import type { Season } from './types';
/** Seasons the app can run. A new one is added here only after it was checked against that season's scaffold (docs/ADAPTERS.md). */
export const SEASONS: Record<string, Season> = { bc26, demo };
export const season = (id: string | null | undefined): Season | null => id ? SEASONS[id] ?? null : null;
