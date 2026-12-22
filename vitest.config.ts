import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'website/test/*.test.ts'],
    env: { TZ: 'UTC' },
    // password hashes are slow on purpose, and most server tests sign in
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
