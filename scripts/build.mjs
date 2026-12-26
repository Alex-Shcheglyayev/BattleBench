import { build } from 'esbuild';
import { build as vite } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], sourcemap: false, minify: false, legalComments: 'none', logLevel: 'warning', outExtension: { '.js': '.cjs' } };
await build({ ...common, entryPoints: { index: 'src/main/index.ts', 'read-worker': 'src/main/read-worker.ts', 'demo-engine': 'src/main/demo-engine.ts', find: 'src/main/find.ts' }, outdir: 'dist/main' });
await build({ ...common, entryPoints: { index: 'src/preload/index.ts' }, outdir: 'dist/preload' });
if (!process.argv.includes('--main')) await vite({ root: 'src/renderer', base: './', plugins: [react()], logLevel: 'warn', build: { outDir: '../../dist/renderer', emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 } });
