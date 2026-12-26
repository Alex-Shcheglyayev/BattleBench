import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';
/** Starts the built app (not a development server) on an empty data folder. */
export interface Running { app: ElectronApplication; page: Page; data: string; saved: string; errors: string[] }
export async function open(o: { data?: string; env?: Record<string, string>; size?: [number, number]; scale?: number } = {}): Promise<Running> {
  const data = o.data ?? fs.mkdtempSync(path.join(os.tmpdir(), 'battlebench ui ')), saved = fs.mkdtempSync(path.join(os.tmpdir(), 'battlebench saved ')), errors: string[] = [];
  const { NODE_OPTIONS: _n, ...env } = process.env as Record<string, string>; void _n;
  const app = await _electron.launch({ args: ['.', ...(o.scale ? [`--force-device-scale-factor=${o.scale}`] : [])], env: { ...env, BATTLEBENCH_DATA: data, BATTLEBENCH_TEST: '1', BATTLEBENCH_SAVE: saved, ...o.env } });
  const page = await app.firstWindow(); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); if (o.size) await size(app, page, ...o.size); await page.waitForSelector('.shell'); return { app, page, data, saved, errors };
}
export async function size(app: ElectronApplication, page: Page, w: number, h: number) { await app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setContentSize(x, y), [w, h] as const); await page.waitForFunction(([x]) => Math.abs(innerWidth - x) < 3, [w]); }
