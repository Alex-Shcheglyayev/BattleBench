import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = process.platform === 'win32' ? '.exe' : '';
export interface Jdk { home: string; version: string; major: number; javac: boolean }
export const javaBin = (home: string) => path.join(home, 'bin', 'java' + exe);
export const javacBin = (home: string) => path.join(home, 'bin', 'javac' + exe);

/** Runs a program with an argument array and no shell. */
export function run(file: string, args: string[], o: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; max?: number } = {}): Promise<{ code: number | null; out: string; err: string; timedOut: boolean }> {
  return new Promise(res => {
    let out = '', err = '', timedOut = false; const max = o.max ?? 400000;
    const p = spawn(file, args, { cwd: o.cwd, env: o.env ?? process.env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const t = o.timeout ? setTimeout(() => { timedOut = true; killTree(p.pid); }, o.timeout) : null;
    p.stdout.on('data', d => { if (out.length < max) out += d; }); p.stderr.on('data', d => { if (err.length < max) err += d; });
    p.on('error', e => { if (t) clearTimeout(t); res({ code: -1, out, err: err + String(e), timedOut }); });
    p.on('close', code => { if (t) clearTimeout(t); res({ code, out, err, timedOut }); });
  });
}
/** Ends a process we started and its children. Callers must own the pid. */
export function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => { try { process.kill(pid); } catch { /* gone */ } });
  else { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } }
}
export function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }
/** Is this pid really the game we started? Process ids get reused, so its command line must carry the attempt id. */
export async function ownsProcess(pid: number, attemptId: string): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return false;
  if (process.platform === 'linux') { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(attemptId); } catch { return false; } }
  if (process.platform === 'win32') {
    const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const r = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { timeout: 15000 });
    return r.out.includes(attemptId);
  }
  const r = await run('/bin/ps', ['-o', 'command=', '-p', String(pid)], { timeout: 5000 });
  return r.out.includes(attemptId);
}

export async function checkJdk(home: string): Promise<Jdk | null> {
  const bin = javaBin(home); if (!fs.existsSync(bin)) return null;
  const r = await run(bin, ['-version'], { timeout: 15000, env: cleanJavaEnv() }), v = /version "([^"]+)"/.exec(r.err + r.out)?.[1];
  if (!v) return null;
  return { home, version: v, major: Number(v.split('.')[0] === '1' ? v.split('.')[1] : v.split(/[.\-+]/)[0]), javac: fs.existsSync(javacBin(home)) };
}
/** JAVA_TOOL_OPTIONS and friends would silently change how the engine runs */
export function cleanJavaEnv(): NodeJS.ProcessEnv { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^(_JAVA_OPTIONS|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|CLASSPATH)$/i.test(k)) delete e[k]; if (process.platform !== 'win32' && !/utf-?8/i.test(e.LC_ALL || e.LC_CTYPE || e.LANG || '')) e.LC_ALL = 'C.UTF-8'; return e; }
/** Java on Windows loses characters outside the system code page in its arguments. Everything we hand over lives below our data folder, so a path relative to the working folder stays plain ASCII even when the user name does not. */
export function relTo(cwd: string, p: string): string { const r = path.relative(cwd, p); return !path.isAbsolute(p) || path.isAbsolute(r) ? p : r || '.'; }

export async function findJdks(prefer: string[], major: number): Promise<Jdk[]> {
  const homes = new Set<string>(prefer.filter(Boolean)), add = (d: string) => { try { for (const n of fs.readdirSync(d)) { homes.add(path.join(d, n)); homes.add(path.join(d, n, 'Contents', 'Home')); } } catch { /* none here */ } };
  if (process.env.JAVA_HOME) homes.add(process.env.JAVA_HOME);
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) if (d && fs.existsSync(path.join(d, 'java' + exe))) { try { homes.add(path.dirname(path.dirname(fs.realpathSync(path.join(d, 'java' + exe))))); } catch { /* broken link */ } }
  if (process.platform === 'win32') for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) if (base) for (const v of ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'Eclipse Foundation']) add(path.join(base, v));
  if (process.platform === 'linux') add('/usr/lib/jvm'); if (process.platform === 'darwin') add('/Library/Java/JavaVirtualMachines');
  add(path.join(os.homedir(), '.jdks')); add(path.join(os.homedir(), '.gradle', 'jdks'));
  const out: Jdk[] = [];
  for (const h of homes) if (fs.existsSync(javaBin(h))) { const j = await checkJdk(h); if (j && !out.some(o => o.home === j.home)) out.push(j); }
  const rank = (j: Jdk) => (j.major === major ? 0 : j.major > major ? 1 : 2) + (j.javac ? 0 : 4);
  return out.sort((a, b) => rank(a) - rank(b));
}
