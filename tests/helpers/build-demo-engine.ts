import { build } from 'esbuild';
export default async () => { await build({ entryPoints: ['src/main/demo-engine.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: 'node_modules/.cache/battlebench/demo-engine.cjs', logLevel: 'error' }); };
