import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'website/test/*.test.ts'],
    env: { TZ: 'UTC' },
  },
});
