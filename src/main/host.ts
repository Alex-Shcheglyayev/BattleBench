import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { alive, cleanJavaEnv, killTree, ownsProcess, run } from './java';
import type { Host, Proc } from './scheduler';

/** Real processes. The logs go straight from the game into files, so a crash of the app does not cut them off. */
export function startProcess(file: string, args: string[], cwd: string, stdout: string, stderr: string, belowNormal: boolean, env: NodeJS.ProcessEnv = cleanJavaEnv()): Proc {
  const o = openSync(stdout, 'w'), e = openSync(stderr, 'w');
  const p = spawn(file, args, { cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', o, e] }); closeSync(o); closeSync(e);
  if (belowNormal && p.pid) { try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it may have ended already */ } }
  let code: number | null | undefined; const cbs: ((c: number | null) => void)[] = [], fin = (c: number | null) => { if (code !== undefined) return; code = c; cbs.forEach(f => f(c)); };
  p.on('error', () => fin(-1)); p.on('exit', c => fin(c ?? -1));
  return { pid: p.pid, onExit: cb => { if (code !== undefined) cb(code); else cbs.push(cb); }, kill: () => killTree(p.pid) };
}
export async function findByAttempt(id: string): Promise<number | null> {
  if (process.platform === 'linux') { for (const d of readdirSync('/proc')) if (/^\d+$/.test(d) && Number(d) !== process.pid) { try { if (readFileSync(`/proc/${d}/cmdline`, 'utf8').includes(id)) return Number(d); } catch { /* gone */ } } return null; }
  if (process.platform === 'win32' && /^[0-9a-f-]{36}$/.test(id)) {
    const r = await run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*battlebench.attempt=${id}*' } | Select-Object -ExpandProperty ProcessId -First 1`], { timeout: 20000 });
    return Number(r.out.trim()) || null;
  }
  return null;
}
export async function memoryMb(pids: number[]): Promise<number | null> {
  if (!pids.length) return null;
  if (process.platform === 'linux') { let kb = 0; for (const p of pids) { try { kb += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] ?? 0); } catch { /* gone */ } } return kb ? kb / 1024 : null; }
  if (process.platform !== 'win32') return null;
  const r = await run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pids.map(Number).join(',')} -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum`], { timeout: 15000 });
  const n = Number(r.out.trim()); return n ? n / 1048576 : null;
}
export function lagMeter() { const h = monitorEventLoopDelay({ resolution: 10 }); h.enable(); return (reset: boolean) => { const v = h.percentile(99) / 1e6; if (reset) h.reset(); return v; }; }
export const processOwnership: Pick<Host, 'owns' | 'find' | 'killPid' | 'alive'> = { owns: ownsProcess, find: findByAttempt, killPid: killTree, alive };
