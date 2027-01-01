import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist/', 'coverage/', 'test-results/', 'playwright-report/', 'web/src/api-schema.d.ts']),
  {
    files: ['**/*.mjs', '**/*.ts'],
    extends: [eslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [tseslint.configs.recommended],
  },
  {
    // Some functions of the browser tests run inside the page.
    files: ['web/src/**', 'test/e2e/web.spec.mjs'],
    languageOptions: { globals: globals.browser },
  },
  prettier,
]);
