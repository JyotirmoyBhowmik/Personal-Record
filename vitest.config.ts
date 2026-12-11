import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
    hookTimeout: 45_000,
    testTimeout: 30_000,
  },
});
