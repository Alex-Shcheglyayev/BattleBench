import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fromProgram, readArt } from '../../src/main/art';
import { parse, PcMeter, script, use, type Raw } from '../../src/main/pc';
import { ended, go, lab, plan, tmp, until } from '../helpers/lab';

// invented pictures only: the real ones belong to Battlecode and never come into this repository
const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(40, n)]);
/** the smallest file that looks like the client: one section with names, packed pictures and the table that lists them */
function program(files: Record<string, Buffer>, spoil?: (b: Buffer, table: number) => void) {
  const V = 0x1000, R = 0x400, BASE = 0x140000000n, parts: Buffer[] = [], put = (b: Buffer) => { const at = parts.reduce((a, x) => a + x.length, 0); parts.push(b, Buffer.alloc((8 - b.length % 8) % 8)); return at; };
  const rows = Object.entries(files).map(([n, b]) => { const name = Buffer.from('/static/img/' + n), z = zlib.brotliCompressSync(b); return [put(name), name.length, put(z), z.length]; }), table = put(Buffer.concat(rows.map(([a, n, d, s]) => { const r = Buffer.alloc(32); r.writeBigUInt64LE(BASE + BigInt(V + a), 0); r.writeBigUInt64LE(BigInt(n), 8); r.writeBigUInt64LE(BASE + BigInt(V + d), 16); r.writeBigUInt64LE(BigInt(s), 24); return r; })));
  const body = Buffer.concat([...parts, Buffer.alloc(512)]), h = Buffer.alloc(R); h.write('MZ', 0, 'latin1'); h.writeUInt32LE(0x80, 60); h.write('PE\0\0', 0x80, 'latin1'); h.writeUInt16LE(1, 0x86); h.writeUInt16LE(240, 0x94); h.writeUInt16LE(0x20b, 0x98); h.writeBigUInt64LE(BASE, 0x80 + 48); const s = 0x80 + 24 + 240; h.writeUInt32LE(V, s + 12); h.writeUInt32LE(body.length, s + 16); h.writeUInt32LE(R, s + 20);
  const o = Buffer.concat([h, body]); spoil?.(o, R + table); return o;
}

describe('pictures from the client of the user', () => {
  const files = { 'icons/cheese_64x64.png': png(1), 'robots/cheddar/rat_king_64x64.png': png(2), 'robots/cat/cat_feed_3.png': png(3), 'icons/other_thing.png': png(4) };
  it('takes the known pictures out of the program and nothing else', () => { const a = fromProgram(program(files)); expect(Object.keys(a).sort()).toEqual(['icons/cheese_64x64.png', 'robots/cat/cat_feed_3.png', 'robots/cheddar/rat_king_64x64.png']); expect(Buffer.compare(Buffer.from(a['robots/cheddar/rat_king_64x64.png']), png(2))).toBe(0); });
  it('survives damaged and foreign files', () => {
    expect(fromProgram(Buffer.alloc(5000, 7))).toEqual({}); const good = program(files); for (let n = 0; n < good.length; n += 97) expect(() => fromProgram(good.subarray(0, n))).not.toThrow();
    expect(Object.keys(fromProgram(program(files, (b, t) => { b.writeUInt32LE(0xfffffff0, t + 24); b.writeUInt32LE(0x7fffffff, t + 48); })))).toEqual(['robots/cat/cat_feed_3.png']);
  });
  it('reads an unpacked client, remembers it, and says null when there is none', async () => {
    const l = await lab({ demo: false }); expect(await l.s.clientArt()).toBeNull(); const dir = tmp('client'), f = path.join(dir, 'battlecode-client.exe'); fs.writeFileSync(f, 'not a program'); fs.mkdirSync(path.join(dir, 'static/img/icons'), { recursive: true }); fs.writeFileSync(path.join(dir, 'static/img/icons/rat_trap.png'), png(5)); expect(Object.keys(readArt(f))).toEqual(['icons/rat_trap.png']);
    l.s.saveSettings({ viewerPath: f }); expect(Object.keys((await l.s.clientArt())!)).toEqual(['icons/rat_trap.png']); l.s.saveSettings({ viewerPath: '' }); expect(Object.keys((await l.s.clientArt())!)).toEqual(['icons/rat_trap.png']); fs.rmSync(f); expect(await l.s.clientArt()).toBeNull(); await l.close();
  });
});

describe('how busy the PC is', () => {
  const raw = (at: number, cpu: number, written = 0): Raw => ({ at, procs: [{ pid: 7, cpuMs: cpu, memory: 100, read: 0, written }, { pid: 8, cpuMs: cpu * 9, memory: 900, read: 0, written: 0 }], disk: null, gpu: null });
  it('counts only the games of this app, as a share of the whole PC', () => { expect(use(raw(3000, 5000, 4000), raw(1000, 1000), new Set([7]), 8)).toMatchObject({ processes: 1, cpu: 25, memory: 100, written: 2000 }); expect(use(raw(3000, 5000), null, new Set([7]), 8)!.cpu).toBeNull(); expect(use(null, null, new Set(), 8)).toBeNull(); expect(use(raw(3000, 10), raw(1000, 5000), new Set([7]), 8)!.cpu).toBe(0); });
  it('reads what the helper prints', () => {
    const l = (...c: (string | number)[]) => ['pc', ...c].join('\t'), r = parse(l(100, 'Card', '11,10,20,5,6', '1000,2000,91', 'pid_4_luid_x_eng_0_engtype_3D,12;pid_11_luid_x_eng_0_engtype_3D,5;pid_4_luid_x_eng_3_engtype_Copy,9', 1500) + '\r')!; expect(r).toMatchObject({ disk: { read: 1000, written: 2000, active: 9 }, gpu: { use: 17, games: 5, memory: 1500, name: 'Card' }, procs: [{ pid: 11, cpuMs: 10 }] });
    expect(parse(l(1, '', '', '', '', 0))).toEqual({ at: 1, procs: [], disk: null, gpu: null }); expect(parse(l(1, '', '1,2,3,4,5;6,7,8,9,10', '', '', 0))!.procs).toHaveLength(2); for (const x of ['', 'oops', 'pc', l('x', '', '', '', '', 0)]) expect(parse(x)).toBeNull(); expect(script(42)).toContain('Get-Process -Id 42'); expect(script(42)).not.toContain('"');
  });
  it.skipIf(process.platform === 'win32')('starts one helper while somebody asks, and ends it', async () => {
    const f = path.join(tmp('pc'), 'helper'); fs.writeFileSync(f, '#!/bin/sh\nn=0; while true; do n=$((n+1000)); printf "pc\\t$n\\tCard\\t$$,$((n*4)),50,0,0\\t1,2,60\\t\\t0\\n"; echo $$ > "$0.pid"; sleep 0.1; done\n', { mode: 0o755 }); const m = new PcMeter(() => ({ cpu: 1, memory: 2 }), f, 'win32'), pid = () => Number(fs.readFileSync(f + '.pid', 'utf8')), alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
    expect(m.read([]).waiting).toBe(true); await until(() => fs.existsSync(f + '.pid') && m.read([pid()]).games?.cpu); const p = pid(), u = m.read([p]); expect(u).toMatchObject({ waiting: false, note: '', app: { cpu: 1 }, disk: { read: 1, written: 2, active: 40 }, gpu: { name: 'Card' }, games: { processes: 1, memory: 50 } }); expect(m.running).toBe(true); m.stop(); expect(m.running).toBe(false); await until(() => !alive(p));
    m.read([]); await until(() => pid() !== p); const q = pid(); await until(() => !m.running, 12000); await until(() => !alive(q));                       // nobody asked again
  }, 25000);
  it('gives up after three failures and says so', async () => { const m = new PcMeter(() => ({ cpu: 0, memory: 0 }), '/no/such/program', 'win32'); await until(() => m.read([]).note !== ''); expect(m.read([])).toMatchObject({ waiting: false, games: null, disk: null }); m.stop(); });
  it('says how long a batch took', async () => { const l = await lab({ env: { BATTLEBENCH_DEMO_MS: '150' } }), id = await go(l.s, plan(l.s)); await ended(l.s, id); const t = l.s.experiments().find(e => e.id === id)!.tookSeconds!; expect(t).toBeGreaterThan(.1); expect(t).toBeLessThan(30); await l.close(); });
});
