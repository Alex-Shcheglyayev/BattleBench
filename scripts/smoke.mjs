/** Starts the packaged program on an empty data folder, opens the demo and checks that the window works. Uses the browser's own test port. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
const exe = path.resolve(process.argv[2]), data = fs.mkdtempSync(path.join(os.tmpdir(), 'battlebench smoke ')), port = 9222 + Math.floor(Math.random() * 500), p = spawn(exe, [`--remote-debugging-port=${port}`], { env: { ...process.env, BATTLEBENCH_DATA: data }, stdio: 'inherit' });
let code = 1;
try {
  let b; for (let i = 0; i < 60 && !b; i++) { await new Promise(r => setTimeout(r, 500)); b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); } if (!b) throw new Error('the window did not open');
  let page; for (let i = 0; i < 40 && !page; i++) { page = b.contexts()[0].pages()[0]; await new Promise(r => setTimeout(r, 250)); }
  if (!page.url().startsWith('file:')) throw new Error(`unexpected address ${page.url()}`); await page.getByRole('button', { name: 'Open the demo project' }).click(); await page.getByRole('heading', { name: 'New experiment' }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: '5 varied sizes' }).click(); console.log(`${path.basename(exe)} works: ${await page.evaluate(() => navigator.userAgent.match(/\(([^)]*)\)/)[1])}, page ${page.url().split('/').slice(-3).join('/')}`); code = 0; await b.close();
} catch (e) { console.error(e); } finally { p.kill(); setTimeout(() => process.exit(code), 500); }
