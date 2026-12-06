// Root ESLint "flat" config shared by all TypeScript packages.
// apps/web adds React rules: hooks used correctly, and fast-refresh-safe component files.
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      'packages/contracts/src/generated/**',
      'apps/api/src/generated/**', // Prisma client (generated)
      'services/**', // Python service: linted by Ruff, not ESLint
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      // Allow intentionally unused parameters/variables when prefixed with "_".
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // React rules for the app code only (not the Node-side Playwright tests in e2e/).
    files: ['apps/web/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // Tests and app wiring files export helpers next to components; fast refresh
    // doesn't matter there.
    files: ['apps/web/src/**/*.test.tsx', 'apps/web/src/test/**', 'apps/web/src/app/**'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  // Must be last: turns off stylistic rules that Prettier handles.
  prettier,
);
