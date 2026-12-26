import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiArg, ApiName, ApiRet, Boot, Bridge } from '../shared/api';
import type { BotEntry, Group, MapEntry, PlanInput, Preset, ProjectInfo, RunnerState, Settings } from '../shared/types';
import type { Ask } from './parts/ui';

declare global { interface Window { battlebench: Bridge } }
export const call = <K extends ApiName>(name: K, ...a: ApiArg<K> extends undefined ? [] : [ApiArg<K>]): Promise<ApiRet<K>> => (window.battlebench.invoke as (n: string, a?: unknown) => Promise<ApiRet<K>>)(name, a[0]);
export type Screen = 'new' | 'live' | 'results' | 'review' | 'weak' | 'library' | 'settings';
export interface Toast { id: number; level: 'ok' | 'error' | 'info'; text: string }

/** what the window remembers between visits. Only comfort; everything that matters is in the database. */
export function useSaved<T extends string | number | boolean>(key: string, start: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => { try { const s = JSON.parse(localStorage.getItem('bb.' + key) ?? 'null'); return typeof s === typeof start ? s : start; } catch { return start; } });
  return [v, x => { set(x); try { localStorage.setItem('bb.' + key, JSON.stringify(x)); } catch { /* not important */ } }];
}
/** Remembers a choice while the app is open, so that going to another screen and back changes nothing. */
const kept = new Map<string, unknown>();
export function useKept<T>(key: string, start: T): [T, (v: T | ((o: T) => T)) => void] { const [v, set] = useState<T>(() => kept.has(key) ? kept.get(key) as T : start); return [v, x => set(o => { const n = typeof x === 'function' ? (x as (o: T) => T)(o) : x; kept.set(key, n); return n; })]; }
/** for the element that scrolls: puts it back where it was when the screen comes back */
export function useScroll(key: string) { const put = useRef(false), el = useRef<HTMLDivElement | null>(null); useEffect(() => { const e = el.current, y = kept.get('y' + key) as number | undefined; if (!e || put.current) return; if (!y || e.scrollHeight > y + e.clientHeight * .5) { put.current = true; if (y) e.scrollTop = y; } }); return { ref: el, onScroll: (e: React.UIEvent<HTMLDivElement>) => { if (put.current && e.target === e.currentTarget) kept.set('y' + key, e.currentTarget.scrollTop); } }; }
export const emptyPlan = (workers: number, maps: string[] = []): PlanInput => ({ mode: 'compare', name: '', baselines: [], candidates: [], opponents: [], maps, sides: ['A', 'B'], order: 'interleave', workers, retention: 'all', purpose: 'tuning', changeSummary: '', reuse: false });

export interface App {
  boot: Boot; settings: Settings; project: ProjectInfo | null; bots: BotEntry[]; maps: MapEntry[]; mapOf: (id: string | null) => MapEntry | null; groups: Group[]; presets: Preset[]; runner: RunnerState | null; tick: number;
  screen: Screen; go: (s: Screen) => void; experiment: string | null; openResults: (id: string | null) => void; review: Review | null; openReview: (r: Review | null) => void;
  plan: PlanInput; setPlan: (f: (p: PlanInput) => PlanInput) => void; recentBots: string[]; used: (ids: string[]) => void;
  toast: (t: string, level?: Toast['level']) => void; ask: (a: Ask) => void; attempt: <T>(f: () => Promise<T>) => Promise<T | undefined>; save: (s: Partial<Settings>) => Promise<void>; setProject: (p: ProjectInfo | null) => void; reload: () => Promise<void>; setGroups: (g: Group[]) => void; setPresets: (p: Preset[]) => void;
}
export interface Review { experiment: string; baseline: string | null; candidate: string | null; queue: string; subjects: [string | null, string] | null; from?: Screen; view?: 'watch' | 'compare' | 'summary'; watch?: 0 | 1; file?: string; round?: number; unit?: number; /** two games of a benchmark, which can come from different experiments */ duel?: { la: string; lb: string; list: { a: string; b: string; map: string; opp: string; side: 'A' | 'B'; d: number }[] } }

export function useAppState(boot: Boot): Omit<App, 'ask'> & { toasts: Toast[]; dropToast: (n: number) => void } {
  const [settings, setSettings] = useState(boot.settings), [project, setProject] = useState(boot.project), [bots, setBots] = useState<BotEntry[]>([]), [maps, setMaps] = useState<MapEntry[]>([]), [groups, setGroups] = useState<Group[]>([]), [presets, setPresets] = useState<Preset[]>([]), [runner, setRunner] = useState<RunnerState | null>(null), [tick, setTick] = useState(0);
  const [screen, go] = useState<Screen>('new'), [experiment, setExperiment] = useState<string | null>(null), [review, setReview] = useState<Review | null>(() => { try { const r = JSON.parse(localStorage.getItem('bb.review') ?? 'null'); return r && typeof r.experiment === 'string' ? { ...r, from: undefined, round: undefined, unit: undefined } : null; } catch { return null; } }), [toasts, setToasts] = useState<Toast[]>([]), n = useRef(0);
  const pid = project?.id ?? 'none', [plans, setPlans] = useState<Record<string, PlanInput>>(() => { try { return JSON.parse(localStorage.getItem('bb.plans') ?? '{}'); } catch { return {}; } }), [recent, setRecent] = useState<Record<string, string[]>>(() => { try { return JSON.parse(localStorage.getItem('bb.recent') ?? '{}'); } catch { return {}; } });
  useEffect(() => { const t = setTimeout(() => { try { localStorage.setItem('bb.plans', JSON.stringify(plans)); localStorage.setItem('bb.recent', JSON.stringify(recent)); } catch { /* not important */ } }, 400); return () => clearTimeout(t); }, [plans, recent]);
  const dropToast = useCallback((id: number) => setToasts(t => t.filter(x => x.id !== id)), []);
  const toast = useCallback((text: string, level: Toast['level'] = 'ok') => { const id = ++n.current; setToasts(t => [...t.slice(-3), { id, level, text }]); setTimeout(() => dropToast(id), level === 'error' ? 12000 : 5000); }, [dropToast]);
  const attempt = useCallback(async <T,>(f: () => Promise<T>) => { try { return await f(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); return undefined; } }, [toast]);
  const reload = useCallback(async () => { const [b, m, g, p, i] = await Promise.all([call('bots'), call('maps'), call('groups'), call('presets'), call('boot')]); setBots(b); setMaps(m); setGroups(g); setPresets(p); setProject(i.project); setSettings(i.settings); }, []);
  useEffect(() => { void attempt(reload); void attempt(async () => setRunner(await call('runner'))); let busy = false, again = false; const state = async () => { if (busy) { again = true; return; } busy = true; try { do { again = false; setRunner(await call('runner')); } while (again); } catch { /* closing */ } finally { busy = false; } };
    return window.battlebench.on(e => { if (e.type === 'state') void state(); else if (e.type === 'results') { setTick(t => t + 1); void state(); } else void attempt(reload); }); }, [attempt, reload]);
  const byId = useRef(new Map<string, MapEntry>()); byId.current = new Map(maps.map(m => [m.id, m]));
  const plan = { ...emptyPlan(settings.workers), ...plans[pid] };
  return { boot, settings, project, bots, maps, mapOf: id => id ? byId.current.get(id) ?? null : null, groups, presets, runner, tick, screen, go, experiment, openResults: id => { setExperiment(id); go('results'); }, review, openReview: r => { setReview(r); try { localStorage.setItem('bb.review', JSON.stringify(r)); } catch { /* only comfort */ } go('review'); },
    plan, setPlan: f => setPlans(o => ({ ...o, [pid]: f({ ...emptyPlan(settings.workers), ...o[pid] }) })), recentBots: recent[pid] ?? [], used: ids => setRecent(o => ({ ...o, [pid]: [...new Set([...ids, ...(o[pid] ?? [])])].slice(0, 8) })),
    toast, attempt, save: async s => { await attempt(async () => setSettings(await call('saveSettings', s))); }, setProject, reload, setGroups, setPresets, toasts, dropToast };
}
