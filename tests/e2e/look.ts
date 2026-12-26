import { open } from './app';
/** Opens one saved replay in the viewer and takes pictures of it, for looking at the layout by hand: tsx tests/e2e/look.ts file.bc26 folder [width height] */
const [file, out, w, h] = process.argv.slice(2), W = Number(w ?? 1366), H = Number(h ?? 768);
const r = await open({ env: { BATTLEBENCH_PICK_FILE: file }, size: [W, H] }), p = r.page; let n = 0; const shot = async (s: string) => { await p.waitForTimeout(400); await p.screenshot({ path: `${out}/${W}-${++n}-${s}.png` }); }; p.setDefaultTimeout(8000);
try {
  await p.keyboard.press('Control+4'); await p.getByRole('button', { name: 'Open replay files' }).first().click(); await p.locator('.mapbox canvas').waitFor(); await shot('open'); const seek = async (x: number) => { await p.getByRole('spinbutton', { name: 'Round', exact: true }).fill(String(x)); };
  await seek(120); await p.getByRole('button', { name: 'Hide the list of games' }).click(); await p.locator('.flag').first().waitFor(); await shot('flags'); await p.locator('.flag').first().click(); await shot('flagged'); for (const t of ['History', 'Decision', 'Knowledge', 'Sources']) { await p.getByRole('radio', { name: t, exact: true }).click({ force: true }); await shot(t); }
  await p.getByRole('radio', { name: 'This unit' }).click({ force: true }).catch(() => {}); await p.getByRole('radio', { name: 'Knowledge', exact: true }).click({ force: true }); await p.getByRole('radio', { name: 'This unit' }).click({ force: true }); await shot('pov'); await p.getByRole('button', { name: 'Copy for Claude' }).click(); await shot('copy');
} catch (e) { console.log(String(e).slice(0, 600)); await shot('error'); }
console.log('errors', r.errors); await r.app.close();
