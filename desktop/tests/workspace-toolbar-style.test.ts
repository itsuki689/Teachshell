import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parse, compileStyle } from '@vue/compiler-sfc';

test('compiled dark toolbar styles hide only the capsule outline, never the document or controls', async () => {
  const filename = new URL('../src/components/WorkspaceToolbar.vue', import.meta.url);
  const { descriptor } = parse(await fs.readFile(filename, 'utf8'));
  const result = compileStyle({
    filename: filename.pathname,
    source: descriptor.styles[0].content,
    id: 'data-v-toolbar-regression',
    scoped: true,
  });
  assert.deepEqual(result.errors, []);
  const hidingRules = [...result.code.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
    ([, selector, declarations]) =>
      selector.includes(':root') && /display:\s*none\b/.test(declarations),
  );
  assert.equal(hidingRules.length, 2, 'Dark and system-dark appearances both hide the outline');
  for (const [, selector] of hidingRules) {
    // Vue discards selectors outside :global(...), including trailing pseudo-elements.
    assert.match(
      selector.trim(),
      /^:root\[data-theme=['"](?:dark|system)['"]\] \.workspace-shortcuts::before$/,
    );
  }
});
