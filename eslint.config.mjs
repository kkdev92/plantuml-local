import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * What each folder of src/ may import besides its own files: only folders
 * listed above it here, so that no two folders read each other. Where
 * `vscode` is not set, the folder does not import the `vscode` module
 * either: its files are tested as plain modules. src/features, which wires
 * the folders to VS Code, reads them all, and src/extension.ts reads it.
 */
const READS = {
  core: { folders: [] },
  grammar: { folders: [] },
  document: { folders: ['core'] },
  worker: { folders: ['core'] },
  render: { folders: ['core', 'document'] },
  includes: { folders: ['core', 'document', 'render'], vscode: true },
  language: { folders: ['core', 'document', 'grammar', 'includes'], vscode: true },
  export: { folders: ['core', 'document', 'grammar', 'render', 'includes'] },
  diagnostics: { folders: ['core', 'document', 'render', 'includes'] },
  preview: { folders: ['core', 'document', 'render', 'includes'] },
  viewer: { folders: ['core', 'document', 'render', 'includes', 'export'] },
  features: {
    folders: ['core', 'grammar', 'document', 'worker', 'render', 'includes', 'language', 'export', 'diagnostics', 'preview', 'viewer'],
    vscode: true,
  },
};

// A folder READS leaves out would be held to nothing, and one that reads a
// folder listed below it could be read back: both stop the lint.
const unlisted = readdirSync(join(import.meta.dirname, 'src'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !Object.hasOwn(READS, entry.name))
  .map((entry) => `src/${entry.name}/`);
if (unlisted.length > 0) {
  throw new Error(`eslint.config.mjs: READS does not say what ${unlisted.join(', ')} may import.`);
}
Object.entries(READS).forEach(([folder, { folders }], index, all) => {
  const above = all.slice(0, index).map(([name]) => name);
  const below = folders.filter((name) => !above.includes(name));
  if (below.length > 0) {
    throw new Error(`eslint.config.mjs: in READS, ${folder} reads ${below.join(', ')}, which is not listed above it.`);
  }
});

const importDirection = Object.entries(READS).map(([folder, { folders, vscode = false }]) => ({
  files: [`src/${folder}/**/*.ts`],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            // Any import that leaves the folder, but for the folders it may read.
            regex: folders.length === 0 ? '^\\.\\./' : `^\\.\\./(?!(?:${folders.join('|')})/)`,
            message:
              folders.length === 0
                ? `src/${folder}/ imports no other folder of src/ (READS in eslint.config.mjs).`
                : `src/${folder}/ imports only ${folders.map((name) => `src/${name}/`).join(', ')} (READS in eslint.config.mjs).`,
          },
        ],
        ...(vscode
          ? {}
          : {
              paths: [
                {
                  name: 'vscode',
                  message: `src/${folder}/ is tested without VS Code and does not import vscode (READS in eslint.config.mjs).`,
                },
              ],
            }),
      },
    ],
  },
}));

// VS Code draws `[text](command:…)` as a link that runs the command in a
// notification, a progress message and the prompt of an input box. So a text
// goes there as a fixed one, `l10n.t('…')` with no values, or through
// plainText (src/core/messages.ts).
const FIXED_OR_PLAIN = (at) =>
  `:not([${at}.callee.name='plainText']):not([${at}.callee.property.name='t'][${at}.arguments.length=1])`;
const plainMessages = [
  `CallExpression:matches([callee.object.name='notify'], [callee.object.property.name='notify'])${FIXED_OR_PLAIN('arguments.0')}`,
  `CallExpression[callee.property.name='report'] > ObjectExpression > Property[key.name='message']${FIXED_OR_PLAIN('value')}`,
  `CallExpression[callee.object.property.name='progress'] > ObjectExpression > Property[key.name='title']${FIXED_OR_PLAIN('value')}`,
  `CallExpression[callee.object.property.name='ask'] > ObjectExpression > Property[key.name='prompt']${FIXED_OR_PLAIN('value')}`,
].map((selector) => ({
  selector,
  message: 'VS Code would draw a link written in this text: pass it through plainText (src/core/messages.ts).',
}));

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/explicit-function-return-type': 'warn',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/strict-boolean-expressions': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      'no-console': 'warn',
      'eqeqeq': ['error', 'always'],
      'curly': ['error', 'all'],
    },
  },
  ...importDirection,
  {
    files: ['src/**/*.ts'],
    rules: { 'no-restricted-syntax': ['error', ...plainMessages] },
  },
  {
    // The tests are held to the same rules, but for these, which their idioms break.
    files: ['test/**/*.ts'],
    rules: {
      // expect(mock.method).toHaveBeenCalled() passes a method unbound, as
      // the rule's documentation says of test files.
      '@typescript-eslint/unbound-method': 'off',
      // The stubs keep the async signatures of the APIs they stand in for.
      '@typescript-eslint/require-await': 'off',
      // Helpers and callbacks local to a test; their types are inferred.
      '@typescript-eslint/explicit-function-return-type': 'off',
      // Asymmetric matchers such as expect.any() are typed any.
      '@typescript-eslint/no-unsafe-assignment': 'off',
      // A rest destructuring leaves out a field by naming it.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    // The scripts, the pages and what launches test/eh are JavaScript. tsc
    // checks them as far as their types are inferred or written in JSDoc
    // (scripts/tsconfig.json, tsconfig.media.json, test/tsconfig.json), and
    // the rules that need every type are off.
    files: ['scripts/**/*.mjs', 'media/**/*.js', 'test/eh/*.mjs'],
    rules: {
      // tsc reports a name nothing declares, and knows what Node and a page give.
      'no-undef': 'off',
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/strict-boolean-expressions': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    // The scripts say what they do on the console.
    files: ['scripts/**/*.mjs'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // The pages are the scripts of a web page, not modules. Their project is
    // named here: all under media/ ships, so no tsconfig.json is beside them.
    files: ['media/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      parserOptions: {
        projectService: false,
        project: './tsconfig.media.json',
      },
    },
  },
  {
    // What is not linted: what is built, the CommonJS workers of the
    // integration tests, and the configuration files in the root.
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '**/*.cjs', '*.mjs'],
  }
);
