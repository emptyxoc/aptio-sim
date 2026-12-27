import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '.toolchain/**', 'third_party/**'],
    testTimeout: 60_000,
    maxWorkers: 2,
  },
});