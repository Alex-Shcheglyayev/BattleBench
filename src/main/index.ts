import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, shell, utilityProcess } from 'electron';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { contract } from './contract';
import { Service, type BaseHost } from './service';
import { lagMeter, memoryMb, processOwnership, startProcess } from './host';
import type { Proc } from './scheduler';
import type { ApiName } from '../shared/api';

/** Window, bridge and process start. No other file talks to Electron. */
const here = __dirname, page = path.join(here, '..', 'renderer', 'index.html'), test = process.env.BATTLEBENCH_TEST === '1' && !app.isPackaged;
if (process.env.BATTLEBENCH_DATA) app.setPath('userData', path.resolve(process.env.BATTLEBENCH_DATA));
// Chromium has background requests of its own (component updates, spelling dictionaries). With no name lookup and no proxy, none of them can leave the computer.
for (const [k, v] of [['host-resolver-rules', 'MAP * ~NOTFOUND'], ['no-proxy-server', ''], ['disable-background-networking', ''], ['disable-component-update', ''], ['disable-domain-reliability', '']]) app.commandLine.appendSwitch(k, v || undefined);
app.enableSandbox(); nativeTheme.themeSource = 'dark'; Menu.setApplicationMenu(null);
if (!app.requestSingleInstanceLock()) app.quit();
process.on('unhandledRejection', e => console.error('unhandled', e));

let win: BrowserWindow | null = null, service: Service | null = null, quitting = false;

class Reader {
  private w: Worker | null = null; private n = 0; private wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  private get() { if (!this.w) { const w = new Worker(path.join(here, 'read-worker.cjs')); this.w = w; w.on('message', m => { const p = this.wait.get(m.id); this.wait.delete(m.id); if (m.error) p?.no(new Error(m.error)); else p?.ok(m.value); }); const lost = (e: Error) => { if (this.w === w) this.w = null; for (const p of this.wait.values()) p.no(e); this.wait.clear(); }; w.on('error', lost); w.on('exit', () => lost(new Error('The file reader stopped'))); w.unref(); } return this.w; }
  ask(m: object): Promise<any> { const id = ++this.n; return new Promise((ok, no) => { this.wait.set(id, { ok, no }); this.get().postMessage({ id, ...m }); }); }
}
/** the demo engine runs inside Electron's own helper process, so no Node or Java is needed to try the app */
function startDemo(args: string[], stdout: string, stderr: string): Proc {
  const p = utilityProcess.fork(path.join(here, 'demo-engine.cjs'), args, { stdio: 'pipe', serviceName: 'Battlebench demo engine' }), o = createWriteStream(stdout), e = createWriteStream(stderr); p.stdout?.pipe(o); p.stderr?.pipe(e);
  let code: number | null = null; const cbs: ((c: number | null) => void)[] = []; let over = false; p.on('exit', c => { code = c; over = true; setTimeout(() => cbs.forEach(f => f(c)), 20); });
  return { get pid() { return p.pid; }, onPid: cb => { p.once('spawn', () => { if (p.pid) cb(p.pid); }); }, onExit: cb => { if (over) cb(code); else cbs.push(cb); }, kill: () => { p.kill(); } };
}
function host(): BaseHost {
  const r = new Reader(), lag = lagMeter();
  return { ...processOwnership, memoryMb, uiLagMs: lag, start: (l, o, e, low) => l.runtime === 'demo' ? startDemo(l.args, o, e) : startProcess(l.file, l.args, l.cwd, o, e, low), collect: (s, dir, expect) => r.ask({ what: 'collect', season: s, arg: dir, expect }), metrics: (s, file) => r.ask({ what: 'metrics', season: s, arg: file }), same: (s, a, b) => r.ask({ what: 'same', season: s, arg: a, other: b }), study: (s, file, x) => r.ask({ what: 'study', season: s, arg: file, ...x }), art: f => r.ask({ what: 'art', season: '', arg: f }), standings: o => r.ask({ what: 'standings', season: '', arg: '', ...o }), open: (s, file, x) => r.ask({ what: 'open', season: s, arg: file, ...x }), flags: (s, file, x) => r.ask({ what: 'flags', season: s, arg: file, ...x }) };
}

function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 940, minHeight: 600, show: false, backgroundColor: '#15181b', title: 'Battlebench', icon: path.join(here, '..', '..', 'resources', 'icon.png'),
    webPreferences: { preload: path.join(here, '..', 'preload', 'index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, spellcheck: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', e => e.preventDefault());
  win.once('ready-to-show', () => win?.show()); win.on('close', e => { if (!quitting) { e.preventDefault(); void quit(); } }); win.on('closed', () => { win = null; });
  void win.loadFile(page);
}
async function quit() {
  if (quitting) return; const running = service?.sched.slots.length ?? 0;
  if (running && !test) {
    const { response } = await dialog.showMessageBox(win!, { type: 'question', title: 'Games are running', message: `${running} ${running === 1 ? 'game is' : 'games are'} still running.`, detail: 'Finished games are already saved. Games that have not started yet wait until you press Resume next time.\n\nFinish: no new games start, and the app closes after the running ones end.\nStop: the running games are ended now and marked as cancelled. They are not counted as losses.', buttons: ['Finish running games, then close', 'Stop them and close', 'Keep working'], defaultId: 0, cancelId: 2, noLink: true });
    if (response === 2) return;
    if (response === 0) { const e = service!.sched.current(); if (e) service!.sched.drain(e.id); while (service!.sched.slots.length) await new Promise(r => setTimeout(r, 300)); }
  }
  quitting = true; try { await service?.shutdown(); } catch (e) { console.error(e); } app.quit();
}

app.whenReady().then(async () => {
  session.defaultSession.setSpellCheckerEnabled(false); if (process.platform !== 'darwin') session.defaultSession.setSpellCheckerLanguages([]);
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false)); session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|devtools|data|blob):/.test(d.url) }));           // nothing in the window may reach the network
  let timer: NodeJS.Timeout | null = null; const due = new Set<string>(), send = (t: 'state' | 'results' | 'project') => { due.add(t); timer ??= setTimeout(() => { timer = null; for (const type of due) win?.webContents.send('battlebench:event', { type }); due.clear(); }, 150); };
  const w = () => win!;
  try {
    service = new Service(path.join(app.getPath('userData'), 'data'), host(), {
      appUse: () => { const l = app.getAppMetrics(); return { cpu: Math.min(100, l.reduce((a, p) => a + p.cpu.percentCPUUsage, 0)), memory: l.reduce((a, p) => a + p.memory.workingSetSize * 1024, 0) }; },
      pickFolder: async title => process.env.BATTLEBENCH_PICK && test ? process.env.BATTLEBENCH_PICK : (await dialog.showOpenDialog(w(), { title, properties: ['openDirectory'] })).filePaths[0] ?? null,
      pickFiles: async (title, ext) => test && (process.env[`BATTLEBENCH_PICK_${ext.toUpperCase()}`] ?? process.env.BATTLEBENCH_PICK_FILE) ? [(process.env[`BATTLEBENCH_PICK_${ext.toUpperCase()}`] ?? process.env.BATTLEBENCH_PICK_FILE)!] : (await dialog.showOpenDialog(w(), { title, properties: ['openFile', 'multiSelections'], filters: [{ name: ext, extensions: [ext] }] })).filePaths, pickFile: async title => (await dialog.showOpenDialog(w(), { title, properties: ['openFile'] })).filePaths[0] ?? null,
      saveFile: async name => test && process.env.BATTLEBENCH_SAVE ? path.join(process.env.BATTLEBENCH_SAVE, name) : (await dialog.showSaveDialog(w(), { defaultPath: name })).filePath || null, reveal: f => { if (!test) shell.showItemInFolder(f); }, openPath: async p => test ? '' : shell.openPath(p), copy: t => clipboard.writeText(t),
      launch: f => { const c = spawn(f, [], { cwd: path.dirname(f), shell: false, detached: true, stdio: 'ignore' }); c.on('error', e => dialog.showErrorBox('The viewer did not start', String(e.message))); c.unref(); },
    }, app.getVersion(), send);
    await service.init();
  } catch (e) { dialog.showErrorBox('Battlebench cannot open its data', `${e instanceof Error ? e.message : e}\n\nThe data is in ${app.getPath('userData')}. Nothing was deleted.`); quitting = true; app.quit(); return; }
  const from = pathToFileURL(page).href;
  ipcMain.handle('battlebench:call', async (ev, name: unknown, arg: unknown) => {
    if (ev.senderFrame !== win?.webContents.mainFrame || !ev.senderFrame.url.startsWith(from)) return { error: 'refused' };
    if (typeof name !== 'string' || !Object.hasOwn(contract, name)) return { error: 'Unknown request' };
    const p = contract[name as ApiName].safeParse(arg); if (!p.success) return { error: `This request was not valid (${name}: ${p.error.issues[0]?.path.join('.')} ${p.error.issues[0]?.message})` };
    try { return { value: await (service![name as ApiName] as (a: unknown) => unknown)(p.data) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  });
  createWindow();
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (quitting) app.quit(); });
app.on('before-quit', e => { if (!quitting && service) { e.preventDefault(); void quit(); } });
app.on('web-contents-created', (_e, c) => { c.on('will-attach-webview', e => e.preventDefault()); });
