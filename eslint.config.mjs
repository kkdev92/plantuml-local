import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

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
