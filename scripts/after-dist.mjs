/** Looks into the finished package and refuses anything that should not be public, then writes checksums. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { listPackage, extractFile } from '@electron/asar';
const out = 'release', asar = path.join(out, 'win-unpacked', 'resources', 'app.asar'), list = listPackage(asar, {}).map(f => f.replaceAll('\\', '/')).filter(f => /\.[^/]+$/.test(f)), bad = [];
const ok = /^\/(package\.json|resources\/icon\.png|dist\/(main|preload)\/[\w-]+\.cjs|dist\/renderer\/index\.html|dist\/renderer\/assets\/[\w-]+\.(js|css|woff2?))$/;
for (const f of list) if (!ok.test(f)) bad.push(`unexpected file ${f}`);
const all = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else all.push(p); } })(path.join(out, 'win-unpacked'));
for (const f of all) if (/\.(java|class|jar|bc2\d|map2\d|sqlite|db|env|pem|key|map|ts|tsx)$|battlecode/i.test(path.basename(f))) bad.push(`forbidden file ${f}`);
const personal = [process.env.USERNAME, process.env.USER, process.cwd()].filter(x => x && x.length > 4 && x !== 'runner' && x !== 'runneradmin');
for (const f of list) { const s = extractFile(asar, f.slice(1)).toString('latin1'); for (const p of personal) if (s.includes(p)) bad.push(`${f} contains ${p}`); if (/[A-Z]:\\Users\\(?!<)\w+/.test(s)) bad.push(`${f} contains a user folder`); if (/-----BEGIN|gh[pousr]_[A-Za-z0-9]{30}|sk-[A-Za-z0-9]{20}/.test(s)) bad.push(`${f} looks like it holds a credential`); }
fs.writeFileSync(path.join(out, 'CONTENTS.txt'), ['Inside app.asar:', ...list, '', 'Next to it:', ...all.map(f => '/' + path.relative(path.join(out, 'win-unpacked'), f).replaceAll('\\', '/')).sort()].join('\n') + '\n');
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
const files = fs.readdirSync(out).filter(f => f.endsWith('.exe')).sort(); if (files.length !== 2) { console.error('Expected an installer and a portable build, found', files); process.exit(1); }
fs.writeFileSync(path.join(out, 'SHA256SUMS.txt'), files.map(f => `${createHash('sha256').update(fs.readFileSync(path.join(out, f))).digest('hex')}  ${f}`).join('\n') + '\n');
console.log(`${list.length} files in the app, nothing unexpected.\n${fs.readFileSync(path.join(out, 'SHA256SUMS.txt'), 'utf8')}`);
