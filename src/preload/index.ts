import { contextBridge, ipcRenderer } from 'electron';
/** Two functions, nothing else. Names and arguments are checked in the main process. */
contextBridge.exposeInMainWorld('battlebench', {
  invoke: async (name: string, arg?: unknown) => { const r = await ipcRenderer.invoke('battlebench:call', name, arg); if (r?.error !== undefined) throw new Error(r.error); return r.value; },
  on: (cb: (e: unknown) => void) => { const f = (_: unknown, e: unknown) => cb(e); ipcRenderer.on('battlebench:event', f); return () => { ipcRenderer.removeListener('battlebench:event', f); }; },
});
