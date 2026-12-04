import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        // Fast tests against src/ modules. No build step required.
        test: {
          name: 'unit',
          environment: 'node',
          include: ['test/unit/**/*.test.ts'],
          // Fast on an idle machine, but the first test of a file to
          // tokenize compiles the grammar's regular expressions, and a few
          // tests read every source file or every grammar case. Under
          // coverage those take 1 to 5 s, and several times that when the
          // machine is busy: the default of 5 s then fails a run in which
          // nothing is wrong.
          testTimeout: 30_000,
        },
      },
      {
        // Tests that exercise the built dist/ bundles: the worker renders
        // real diagrams (WASM Graphviz included) and the extension bundle
        // is loaded with a stubbed `vscode` module. Run `npm run bundle`
        // first — the npm script does this automatically.
        test: {
          name: 'integration',
          environment: 'node',
          include: ['test/integration/**/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: [
        // Wiring over vscode and the framework, and the extension-host
        // side of the render worker: the integration tests reach them,
        // and `npm run test:integration:coverage` measures them there
        // (vitest.integration-coverage.config.mts). src/extension.ts is
        // the list of what the features declare, with nothing to branch on.
        'src/extension.ts',
        'src/features/**',
        'src/render/client.ts',
        // Worker entry and engine loading need the real 8.5 MB engine,
        // and run in the worker thread: test/integration/worker.test.ts
        // covers them, unmeasured.
        'src/worker/index.ts',
        'src/worker/engine.ts',
        'src/core/types.ts',
      ],
      thresholds: {
        lines: 90,
        branches: 85,
        functions: 90,
        statements: 90,
      },
    },
  },
});
