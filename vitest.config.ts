import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/domain/**/*.test.ts',
      'tests/simulator/**/*.test.ts',
      'tests/unit/**/*.test.ts',
    ],
    testTimeout: 15000,
  },
});
