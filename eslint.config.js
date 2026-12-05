// Root ESLint "flat" config shared by all TypeScript packages.
// React-specific rules are added for apps/web when the frontend is scaffolded (Phase 1, step 6).
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier';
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
  // Must be last: turns off stylistic rules that Prettier handles.
  prettier,
);
