import { useEffect, useState } from 'react';
import { CheckCircle2, Circle, CircleDashed, FolderOpen, Play, ShieldCheck } from 'lucide-react';
import { useApp } from '../main';
import { call } from '../store';
import { Note } from '../parts/ui';

/** First start and every project that is not ready yet. Choosing a folder only reads files; running its code needs a separate yes. */
export const TrustText = () => <><p>Battlecode projects are Gradle projects. Building one, and playing a bot from it, <b>runs code from that folder</b> with your user rights. Trust it only if you know where it came from.</p><p className="mute" style={{ marginTop: 6 }}>So far the app has only read files. It never writes into this folder: bots are copied, compiled and played in the app's own data folder.</p></>;
export function Setup() {
  const app = useApp(), p = app.project, [recent, setRecent] = useState<{ path: string; season: string | null }[]>([]); useEffect(() => { void call('recentProjects').then(setRecent, () => {}); }, [p?.id]);
  const open = (f: () => Promise<unknown>) => app.attempt(async () => { const x = await f(); if (x) { await app.reload(); app.go('new'); } }), ready = p && !p.isDemo, ok = ready && p.supported, mark = (on: boolean, now: boolean) => on ? <CheckCircle2 size={18} className="teal" /> : now ? <Circle size={18} className="amber" /> : <CircleDashed size={18} className="faint" />;
  return <div className="scroll"><div className="setup"><div>
    <h1>Set up your project</h1><p className="mute" style={{ margin: '6px 0 16px' }}>Battlebench plays your bots against others on many maps and shows which change helped, against whom, and which replay explains it.</p>
    <div className="step">{mark(!!ok, !ok)}<div className="col"><h2>Choose the project folder</h2><p className="mute">The folder with build.gradle and gradlew.bat, where you normally run matches. It has to contain Battlecode 2026.</p>{ready && <p className="cut code" data-tip={p.path}>{p.path}</p>}<div className="row wrap"><button className={ok ? 'btn' : 'btn go'} onClick={() => open(() => call('chooseProject'))}><FolderOpen size={15} />{ready ? 'Choose another folder' : 'Choose folder'}</button></div>{ready && !p.supported && <Note level="error">{p.message}{p.problems.map(x => <div key={x.code} className="mute">{x.fix}</div>)}</Note>}</div></div>
    <div className="step">{mark(!!(ok && p.profile), !!ok && !p.profile)}<div className="col"><h2>Find the engine and Java</h2>{ok ? p.profile ? <p className="mute">Engine {p.engineVersion}, Java {p.profile.javaVersion}. {app.bots.length} bots and {app.maps.length} maps found.</p> : p.problems.map(x => <Note key={x.code} level="warning" action={<button className="btn sm" onClick={() => app.go('settings')}>Open engine settings</button>}>{x.text} <span className="mute">{x.fix}</span></Note>) : <p className="mute">Read from your project. The app does not bring its own copy of the game.</p>}</div></div>
    <div className="step">{mark(!!(ok && p.trusted), !!(ok && !p.trusted))}<div className="col"><h2>Trust the project</h2>{ok ? <><TrustText /><div className="row"><button className="btn go" onClick={() => open(() => call('trustProject', true))}><ShieldCheck size={15} />I trust this project</button></div></> : <p className="mute">You decide before anything from the folder is run.</p>}</div></div>
  </div><div className="col gap16">
    <div className="panel"><header><h2>Look around first</h2></header><div className="in-p col"><p className="mute">The demo project has invented bots, maps and results, so you can try every screen without the game or Java. Its results are marked as demo data everywhere and kept apart from real ones.</p><div><button className="btn" onClick={() => open(() => call('openDemo'))}><Play size={14} />Open the demo project</button></div></div></div>
    {recent.length > 0 && <div className="panel"><header><h2>Recent projects</h2></header><div className="in-p col">{recent.map(r => <button key={r.path} className="link cut" data-tip={r.path} onClick={() => open(() => call('openProject', r.path))}>{r.path}</button>)}</div></div>}
    <p className="mute small">Everything stays on this computer. The app has no account, sends nothing, and does not start games on its own.</p>
  </div></div></div>;
}
