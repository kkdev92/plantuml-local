// @ts-check
// Runs test/eh/index.ts inside a real VS Code that has loaded this extension
// from the repository: `main` in package.json points at dist/extension.js,
// the bundle that `npm run bundle` builds and the VSIX ships.
//
// VSCODE_VERSION names the version to run in: a version number, `stable`
// (the current one, and what runs when it is not set) or `oldest`, the
// oldest that package.json supports. CI runs the last two. Each version is
// downloaded once, into .vscode-test/.

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';

import * as esbuild from 'esbuild';
import { runTests } from '@vscode/test-electron';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const tests = join(root, 'out/eh/index.js');

/** The version to run in; `oldest` is read off the manifest: `^1.144.0` is 1.144.0. */
function version() {
  const asked = process.env['VSCODE_VERSION'] ?? 'stable';
  if (asked !== 'oldest') {
    return asked;
  }
  /** @type {{ engines: { vscode: string } }} */
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const oldest = /^\^(\d+\.\d+\.\d+)$/.exec(manifest.engines.vscode)?.[1];
  if (oldest === undefined) {
    throw new Error(`engines.vscode is not a caret range: ${manifest.engines.vscode}`);
  }
  return oldest;
}

// Bundled here, not by scripts/build.mjs: what that writes under dist/ ships.
await esbuild.build({
  entryPoints: [join(here, 'index.ts')],
  outfile: tests,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  logLevel: 'warning',
});

// A profile of its own, thrown away afterwards: nothing of another VS Code
// on the machine is read or written.
const scratch = mkdtempSync(join(tmpdir(), 'plantuml-local-eh-'));
const workspace = join(scratch, 'workspace');
mkdirSync(workspace);

try {
  await runTests({
    version: version(),
    extensionDevelopmentPath: root,
    extensionTestsPath: tests,
    launchArgs: [
      workspace,
      // Only this extension and the ones VS Code brings, in a trusted folder.
      '--disable-extensions',
      '--disable-workspace-trust',
      '--disable-gpu',
      '--locale=en',
      `--user-data-dir=${join(scratch, 'user-data')}`,
      `--extensions-dir=${join(scratch, 'extensions')}`,
      `--shared-data-dir=${join(scratch, 'shared-data')}`,
    ],
  });
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
