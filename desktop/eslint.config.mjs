import { defineConfig } from 'eslint/config';
import { importX } from 'eslint-plugin-import-x';
import vue from 'eslint-plugin-vue';
import ts from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

const parserOptions = {
  project: './tsconfig.json',
  tsconfigRootDir: import.meta.dirname,
  extraFileExtensions: ['.vue'],
};

export default defineConfig(
  {
    files: ['src/**/*.vue'],
    extends: [vue.configs['flat/essential']],
    languageOptions: {
      parser: vueParser,
      parserOptions: { ...parserOptions, parser: ts.parser },
    },
  },
  {
    files: ['{src,electron,shared,plugin-sdk}/**/*.ts', 'vite.config.ts'],
    languageOptions: { parser: ts.parser, parserOptions },
  },
  {
    files: ['src/**/*.vue', '{src,electron,shared,plugin-sdk}/**/*.ts', 'vite.config.ts'],
    plugins: { '@typescript-eslint': ts.plugin, 'import-x': importX },
    rules: {
      'import-x/first': 'error',
      'import-x/order': [
        'error',
        {
          groups: [
            ['builtin', 'external'],
            ['parent', 'sibling', 'index'],
          ],
        },
      ],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
);
