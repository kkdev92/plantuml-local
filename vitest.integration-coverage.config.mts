import { defineConfig } from 'vitest/config';

/**
 * Coverage of what only the integration tests reach: the wiring over
 * VS Code and the framework (src/features) and the extension-host side of
 * the render worker. The unit run (vitest.config.mts) leaves both out.
 *
 * The integration tests load the built bundle, so the bundle is what is
 * measured, and its source map takes the numbers back to the files of
 * src/. A development bundle has one (`npm run bundle`); a production
 * bundle has none, and nothing would be reported.
 */
export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage/integration',
      // The bundle is named for its coverage to be read at all. Once it is
      // mapped back, only the two entries after it are kept: the bundle
      // also holds the rest of src/, which the unit run measures, and the
      // libraries it bundles.
      include: ['dist/extension.js', 'src/features/**/*.ts', 'src/render/client.ts'],
      excludeAfterRemap: true,
      thresholds: {
        'src/features/**/*.ts': {
          lines: 85,
          branches: 70,
          functions: 82,
          statements: 85,
        },
        'src/render/client.ts': {
          lines: 90,
          branches: 80,
          functions: 90,
          statements: 90,
        },
      },
    },
  },
});
