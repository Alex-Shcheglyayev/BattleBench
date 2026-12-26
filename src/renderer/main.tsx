import { loadSprites } from './replay/art';
import { createContext, StrictMode, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Bot, FlaskConical, FolderOpen, RefreshCw, Settings as Cog, SplitSquareHorizontal, Table2, TrendingDown, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/ibm-plex-mono/400.css';
import './style.css';
import type { Boot } from '../shared/api';
import { call, useAppState, type App, type Screen } from './store';
import { Confirm, cx, Note, Tips, type Ask } from './parts/ui';
import { Setup } from './screens/setup';
import { NewExperiment } from './screens/experiment';
import { Live } from './screens/live';
import { Results } from './screens/results';
import { ReplayReview } from './screens/review';
import { Library } from './screens/library';
import { WeakSpots } from './screens/weak';
import { SettingsScreen } from './screens/settings';

const Ctx = createContext<App | null>(null);
export const useApp = () => useContext(Ctx)!;
const NAV: { id: Screen; t: string; I: typeof Bot }[] = [{ id: 'new', t: 'New experiment', I: FlaskConical }, { id: 'live', t: 'Live runs', I: Activity }, { id: 'results', t: 'Results', I: Table2 }, { id: 'review', t: 'Replay review', I: SplitSquareHorizontal }, { id: 'library', t: 'Bot library', I: Bot }, { id: 'weak', t: 'Weak spots', I: TrendingDown }, { id: 'settings', t: 'Settings', I: Cog }];

const Mark = () => <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="10" height="10" rx="2" fill="#35a394" /><rect x="13" y="1" width="10" height="10" rx="2" fill="#3a444b" /><rect x="1" y="13" width="10" height="10" rx="2" fill="#3a444b" /><rect x="13" y="13" width="10" height="10" rx="2" fill="#c4891c" /></svg>;

function Health({ app }: { app: App }) {
  const r = app.runner, p = app.project; let c = '', t = 'Runner idle';
  if (r?.prepare) { c = 'on'; t = r.prepare; } else if (r?.pauseReason) { c = 'warn'; t = r.pauseReason; } else if (r?.running) { c = 'on'; t = `${r.running} running, ${r.done} of ${r.total} done`; } else if (r?.experimentId && r.pending) { c = 'warn'; t = `Paused, ${r.pending} waiting`; } else if (p && (!p.profile || !p.trusted)) { c = 'warn'; t = !p.supported ? 'Season not supported' : !p.profile ? 'Engine not ready' : 'Project not trusted yet'; } else if (p) t = 'Runner ready';
  return <button className="btn plain right" onClick={() => app.go(p && (!p.profile || !p.trusted) && !r?.running ? 'settings' : 'live')} data-tip="State of the runner"><span className={cx('dot', c)} /><span className="cut">{t.split('\n')[0]}</span></button>;
}

function Shell({ boot }: { boot: Boot }) {
  const { toasts, dropToast, ...state } = useAppState(boot), [ask, setAsk] = useState<Ask | null>(null), app: App = { ...state, ask: setAsk }, { project: p, settings: s, runner: r, screen } = app; useEffect(() => { if (p) void loadSprites(); }, [p?.id]);
  useEffect(() => { document.body.classList.toggle('compact', s.density === 'compact'); document.documentElement.classList.toggle('calm', s.reducedMotion); }, [s.density, s.reducedMotion]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.ctrlKey && !e.altKey && /^[1-7]$/.test(e.key) && !document.querySelector('dialog[open]')) { e.preventDefault(); app.go(NAV[Number(e.key) - 1].id); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  useEffect(() => { const x = boot.recovered; if (x && x.adopted + x.finished + x.interrupted) app.toast(`The app was closed during a run. ${x.finished + x.adopted ? `${x.finished + x.adopted} running ${x.finished + x.adopted === 1 ? 'game was' : 'games were'} picked up again. ` : ''}${x.interrupted ? `${x.interrupted} ${x.interrupted === 1 ? 'was' : 'were'} interrupted. ` : ''}Nothing new starts until you press Resume.`, 'info'); }, []);
  const View = screen === 'settings' ? SettingsScreen : screen === 'results' ? Results : screen === 'review' ? ReplayReview : screen === 'live' ? Live : !p || !p.supported || !p.trusted ? Setup : screen === 'library' ? Library : screen === 'weak' ? WeakSpots : NewExperiment;
  return <Ctx.Provider value={app}><div className="shell">
    <div className="brand"><Mark /><span>Battlebench</span></div>
    <header className="bar">{p ? <><button className="btn plain" style={{ paddingLeft: 0 }} onClick={() => app.go('settings')} data-tip={p.path}><FolderOpen size={15} /><span className="cut strong" style={{ color: 'var(--ink)', maxWidth: 260 }}>{p.name}</span></button>{p.isDemo ? <span className="demo" data-tip="Invented bots, maps and results. No Battlecode game is played.">Demo data, not real matches</span> : <span className="mute cut">{p.season ? `Battlecode 20${p.season.slice(2)}` : 'No game found'}{p.engineVersion && `, engine ${p.engineVersion}`}</span>}<button className="btn plain sm" aria-label="Read the project again" data-tip="Read bots and maps again" onClick={() => app.attempt(async () => { await call('refreshProject'); app.toast('Project read again'); })}><RefreshCw size={14} /></button></> : <span className="mute">No project open</span>}<Health app={app} /></header>
    <nav className="nav" aria-label="Screens">{NAV.map(({ id, t, I }, i) => <button key={id} aria-current={screen === id ? 'page' : undefined} onClick={() => app.go(id)} data-tip={`${t} (Ctrl+${i + 1})`}><I size={16} /><span>{t}</span>{id === 'live' && r && r.running > 0 && <span className="count">{r.running}</span>}</button>)}</nav>
    <main><View /></main></div>
    <div className="toasts" aria-live="polite">{toasts.slice(-2).map(t => <Note key={t.id} level={t.level}><div className="row top"><span className="grow">{t.text}</span><button className="btn plain sm" aria-label="Dismiss" onClick={() => dropToast(t.id)}><X size={13} /></button></div></Note>)}</div>
    {ask && <Confirm ask={ask} close={() => setAsk(null)} />}<Tips /></Ctx.Provider>;
}
function Start() { const [b, set] = useState<Boot | null>(null), [e, err] = useState(''); useEffect(() => { call('boot').then(set, x => err(String(x.message ?? x))); }, []); return e ? <div className="page"><Note level="error">{e}</Note></div> : b ? <Shell boot={b} /> : null; }
createRoot(document.getElementById('root')!).render(<StrictMode><Start /></StrictMode>);
