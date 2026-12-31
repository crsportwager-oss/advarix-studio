import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // The Base44 app's server code imports secrets from this virtual module; tests use a fake.
    alias: { 'base44:runtime': fileURLToPath(new URL('./test/fakes/base44-runtime.ts', import.meta.url)) },
  },
  test: {
    // Database tests share one PostgreSQL database, so run files one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
