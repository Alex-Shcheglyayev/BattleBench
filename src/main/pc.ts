import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PcUse } from '../shared/types';

/** One reading of the parts that Node cannot see by itself. Counters only grow; a rate comes from two readings. */
export interface Raw { at: number; procs: { pid: number; cpuMs: number; memory: number; read: number; written: number }[]; disk: { read: number; written: number; active: number | null } | null; gpu: { use: number; games: number; memory: number | null; name: string | null } | null }

const PS = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
/**
 * One small PowerShell process that prints a line every two seconds, as long as the Live runs screen is open. It only reads Windows'
 * own counters, in classes whose names are the same in every language. It ends by itself when the app is gone.
 */
export const script = (parent: number) => `$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $tab=[string][char]9; $n=((Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual' } | ForEach-Object { [string]$_.Name }) -join ', ') -replace '\\s+',' ';
while (Get-Process -Id ${parent}) {
$p=(Get-CimInstance -Query 'SELECT ProcessId,KernelModeTime,UserModeTime,WorkingSetSize,ReadTransferCount,WriteTransferCount FROM Win32_Process WHERE Name=''java.exe''' | ForEach-Object { ([long]$_.ProcessId,[long](([long]$_.KernelModeTime+[long]$_.UserModeTime)/10000),[long]$_.WorkingSetSize,[long]$_.ReadTransferCount,[long]$_.WriteTransferCount) -join ',' }) -join ';';
$d=(Get-CimInstance -Query 'SELECT DiskReadBytesPersec,DiskWriteBytesPersec,PercentIdleTime FROM Win32_PerfFormattedData_PerfDisk_PhysicalDisk WHERE Name=''_Total''' | ForEach-Object { ([long]$_.DiskReadBytesPersec,[long]$_.DiskWriteBytesPersec,[long]$_.PercentIdleTime) -join ',' }) -join ';';
$g=(Get-CimInstance -Query 'SELECT Name,UtilizationPercentage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine WHERE UtilizationPercentage>0' | ForEach-Object { ([string]$_.Name,[long]$_.UtilizationPercentage) -join ',' }) -join ';';
$m=[long](Get-CimInstance -Query 'SELECT DedicatedUsage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory' | Measure-Object DedicatedUsage -Sum).Sum;
[Console]::Out.WriteLine((('pc',[long]([DateTime]::UtcNow.Ticks/10000),$n,$p,$d,$g,$m) -join $tab)); [Console]::Out.Flush(); Start-Sleep -Milliseconds 1700 }`;

/** one line of the helper: pc, time, name of the card, games, disk, engines of the card, its memory; with tabs between, rows end with ; and values with , */
export function parse(line: string): Raw | null {
  const c = line.replace(/[\r\n]+$/, '').split('\t'); if (c.length !== 7 || c[0] !== 'pc' || !/^\d+$/.test(c[1])) return null; const num = (v: unknown) => Number(v) || 0, table = (x: string) => x ? x.split(';').map(r => r.split(',')) : [], procs = table(c[3]).filter(r => r.length === 5).map(r => ({ pid: num(r[0]), cpuMs: num(r[1]), memory: num(r[2]), read: num(r[3]), written: num(r[4]) })), d = table(c[4])[0], engines = new Map<string, number>(), mine = new Set(procs.map(p => p.pid)); let games = 0;
  // like the Task Manager: add up all programs for each engine of the card, then take the busiest engine
  for (const r of table(c[5])) { const use = num(r.at(-1)), n = r[0], pid = Number(/pid_(\d+)/.exec(n)?.[1]), e = n.replace(/^pid_\d+_/, ''); engines.set(e, (engines.get(e) ?? 0) + use); if (mine.has(pid)) games = Math.max(games, use); }
  return { at: num(c[1]), procs, disk: d?.length === 3 ? { read: num(d[0]), written: num(d[1]), active: Math.max(0, Math.min(100, 100 - num(d[2]))) } : null, gpu: c[2] || engines.size || num(c[6]) ? { use: Math.min(100, Math.max(0, ...engines.values())), games: Math.min(100, games), memory: num(c[6]) || null, name: c[2] || null } : null };
}
function linux(pids: number[], last: { read: number; written: number; at: number } | null): { raw: Raw; disk: { read: number; written: number; at: number } } {
  const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }, at = Date.now(), procs = pids.flatMap(pid => { const s = read(`/proc/${pid}/stat`), f = s.slice(s.lastIndexOf(')') + 2).split(' '); if (f.length < 22) return []; const io = read(`/proc/${pid}/io`), n = (k: string) => Number(new RegExp(`^${k}: (\\d+)`, 'm').exec(io)?.[1] ?? 0); return [{ pid, cpuMs: (Number(f[11]) + Number(f[12])) * 10, memory: Number(f[21]) * 4096, read: n('read_bytes'), written: n('write_bytes') }]; });
  let r = 0, w = 0; for (const l of read('/proc/diskstats').split('\n')) { const f = l.trim().split(/\s+/); if (/^(sd[a-z]|vd[a-z]|nvme\d+n\d+)$/.test(f[2] ?? '')) { r += Number(f[5]) * 512; w += Number(f[9]) * 512; } } const s = last ? Math.max(.2, (at - last.at) / 1000) : 1; return { raw: { at, procs, disk: last ? { read: (r - last.read) / s, written: (w - last.written) / s, active: null } : null, gpu: null }, disk: { read: r, written: w, at } };
}
const clock = () => { let busy = 0, all = 0; for (const c of os.cpus()) { const t = c.times, sum = t.user + t.nice + t.sys + t.irq + t.idle; all += sum; busy += sum - t.idle; } return { busy, all }; };

/** what part of the PC the games take, between two readings */
export function use(now: Raw | null, before: Raw | null, pids: Set<number>, cores: number): PcUse['games'] {
  if (!now) return null; const list = now.procs.filter(p => pids.has(p.pid)), was = new Map(before?.procs.map(p => [p.pid, p])), s = before ? (now.at - before.at) / 1000 : 0; let cpu = 0, read = 0, written = 0; for (const p of list) { const b = was.get(p.pid); if (!b || s <= 0) continue; cpu += Math.max(0, p.cpuMs - b.cpuMs) / (10 * s * cores); read += Math.max(0, p.read - b.read) / s; written += Math.max(0, p.written - b.written) / s; }
  return { processes: list.length, cpu: s > 0 ? Math.min(100, cpu) : null, memory: list.reduce((a, p) => a + p.memory, 0), read, written, gpu: now.gpu ? now.gpu.games : null };
}

/** Measures only while somebody looks: a few seconds without a question and the helper process is ended. */
export class PcMeter {
  private child: ChildProcess | null = null; private asked = 0; private watch: NodeJS.Timeout | null = null; private now: Raw | null = null; private before: Raw | null = null; private cpu = clock(); private cpuAt = Date.now(); private share: number | null = null; private disk: { read: number; written: number; at: number } | null = null; private fails = 0; private note = ''; private seen = 0;
  constructor(private self: () => { cpu: number; memory: number }, private program = PS, private platform: NodeJS.Platform = process.platform) {}
  get running() { return !!this.child; }
  read(pids: number[]): PcUse {
    this.asked = Date.now(); this.watch ??= setInterval(() => { if (Date.now() - this.asked > 7000) this.stop(); }, 1500); this.watch.unref?.(); if (this.platform === 'win32') this.start(); else if (this.platform === 'linux' && (!this.now || Date.now() - this.seen > 900)) { const r = linux(pids, this.disk); this.disk = r.disk; this.take(r.raw); }
    const c = clock(); if (Date.now() - this.cpuAt > 700 && c.all > this.cpu.all) { this.share = Math.min(100, 100 * (c.busy - this.cpu.busy) / (c.all - this.cpu.all)); this.cpu = c; this.cpuAt = Date.now(); }
    const cores = os.cpus().length || 1, fresh = this.now && Date.now() - this.seen < 15000 ? this.now : null, games = use(fresh, this.before, new Set(pids), cores); return { cpu: this.share, cores, model: os.cpus()[0]?.model.trim() ?? '', memory: { used: os.totalmem() - os.freemem(), total: os.totalmem() }, games, app: this.self(), disk: fresh?.disk ?? null, gpu: fresh?.gpu ? { use: fresh.gpu.use, memory: fresh.gpu.memory, name: fresh.gpu.name } : null, waiting: !fresh && !this.note && this.platform === 'win32', note: this.note };
  }
  private take(r: Raw) { this.before = this.now; this.now = r; this.seen = Date.now(); this.fails = 0; this.note = ''; }
  private start() {
    if (this.child || this.fails >= 3) return; let buf = ''; const c = spawn(this.program, ['-NoProfile', '-NonInteractive', '-Command', script(process.pid)], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'] }); this.child = c; if (c.pid) try { os.setPriority(c.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* gone already */ }
    c.stdout!.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const r = parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (r) this.take(r); } if (buf.length > 1e6) buf = ''; }); const over = () => { if (this.child !== c) return; this.child = null; if (++this.fails >= 3) this.note = 'Windows did not give these numbers.'; }; c.on('error', over); c.on('exit', over);
  }
  stop() { const c = this.child; this.child = null; c?.kill(); if (this.watch) clearInterval(this.watch); this.watch = null; this.now = this.before = null; this.disk = null; this.share = null; this.fails = 0; this.note = ''; }
}
