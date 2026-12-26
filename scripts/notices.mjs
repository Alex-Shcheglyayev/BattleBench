/** Collects the licence texts of everything that is bundled into the app. Run it after changing dependencies. */
import fs from 'node:fs';
const pkgs = ['react', 'react-dom', 'scheduler', 'lucide-react', 'fflate', 'zod', '@fontsource-variable/archivo', '@fontsource/ibm-plex-mono', 'electron'];
const out = ['# Third-party notices', '', 'Battlebench contains the software below. The Chromium notices that belong to Electron are in LICENSES.chromium.html next to the program.', '', 'Battlebench is an independent project. It contains no code, maps, images or other files from MIT Battlecode, and it is not endorsed by MIT Battlecode. File formats are read by code written for this project from the publicly documented field layout.', ''];
for (const p of pkgs) { const d = `node_modules/${p}`, j = JSON.parse(fs.readFileSync(`${d}/package.json`, 'utf8')), f = fs.readdirSync(d).find(x => /^licen[sc]e/i.test(x)); if (!f) throw new Error(`no licence text for ${p}`); out.push(`## ${j.name} ${j.version} (${j.license})`, '', '```text', fs.readFileSync(`${d}/${f}`, 'utf8').trim(), '```', ''); }
fs.writeFileSync('THIRD_PARTY_NOTICES.md', out.join('\n'));
