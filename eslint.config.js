// @ts-check
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default defineConfig(
  { ignores: ['dist/', 'coverage/', 'node_modules/', 'data/'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.js', 'scripts/*.mjs'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Money must never go through JS floats: Number-based arithmetic on amounts is reviewed manually,
      // but we at least forbid parseFloat, which is the usual way floats sneak in.
      'no-restricted-globals': [
        'error',
        { name: 'parseFloat', message: 'Use decimal arithmetic for amounts.' },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    // Browser screens: plain JavaScript with no build step, linted without type information.
    files: ['src/web/**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      sourceType: 'module',
      globals: {
        document: 'readonly',
        sessionStorage: 'readonly',
        localStorage: 'readonly',
        createImageBitmap: 'readonly',
        crypto: 'readonly',
        FileReader: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        Node: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
  prettier,
);
