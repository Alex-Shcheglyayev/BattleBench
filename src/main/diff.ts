import fs from 'node:fs';
import { walk } from './files';
/** Small line diff between two frozen source folders, for the pair view. */
export function diffDirs(a: string, b: string, norm: [(s: string) => string, (s: string) => string] = [x => x, x => x], limit = 400): { path: string; change: 'added' | 'removed' | 'changed'; lines: string }[] {
  const A = new Map(walk(a).map(f => [norm[0](f.rel), f.abs])), B = new Map(walk(b).map(f => [norm[1](f.rel), f.abs])), out: ReturnType<typeof diffDirs> = [];
  for (const k of [...new Set([...A.keys(), ...B.keys()])].sort()) {
    const x = A.get(k), y = B.get(k);
    if (!x) out.push({ path: k, change: 'added', lines: '' }); else if (!y) out.push({ path: k, change: 'removed', lines: '' });
    else { const s = norm[0](fs.readFileSync(x, 'utf8')), t = norm[1](fs.readFileSync(y, 'utf8')); if (s !== t) out.push({ path: k, change: 'changed', lines: diffLines(s.split(/\r?\n/), t.split(/\r?\n/), limit) }); }
  }
  return out;
}
export function diffLines(a: string[], b: string[], limit: number): string {
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), out: string[] = [];
  if (x.length * y.length > 4e6) return `@@ lines ${s + 1} to ${b.length - e}: ${x.length} old and ${y.length} new lines, too many to show line by line @@`;
  const w = y.length + 1, L = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  let i = 0, j = 0, gap = true;
  while ((i < x.length || j < y.length) && out.length < limit) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; gap = true; continue; }
    if (gap) { out.push(`@@ line ${s + j + 1} @@`); gap = false; }
    if (j >= y.length || i < x.length && L[(i + 1) * w + j] >= L[i * w + j + 1]) out.push('-' + x[i++]); else out.push('+' + y[j++]);
  }
  if (out.length >= limit) out.push('@@ more changes not shown @@');
  return out.join('\n');
}
