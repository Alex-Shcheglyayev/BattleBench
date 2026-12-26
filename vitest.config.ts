import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/{unit,integration}/**/*.test.ts'], testTimeout: 60000, hookTimeout: 60000, globalSetup: 'tests/helpers/build-demo-engine.ts' } });
