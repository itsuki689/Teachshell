import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parse, compileStyle } from '@vue/compiler-sfc';

test('compiled toolbar styles keep the document and capsule visible with a click-through outline', async () => {
  const filename = new URL('../src/components/WorkspaceToolbar.vue', import.meta.url);
  const { descriptor } = parse(await fs.readFile(filename, 'utf8'));
  const result = compileStyle({
    filename: filename.pathname,
    source: descriptor.styles[0].content,
    id: 'data-v-toolbar-regression',
    scoped: true,
  });
  assert.deepEqual(result.errors, []);
  assert.ok(result.rawResult);
  let clickThrough = false;
  // Check compiled selectors because Vue can drop trailing selectors outside :global(...).
  result.rawResult.root.walkRules((rule) => {
    if (!/:root|\.workspace-shortcuts|button/.test(rule.selector)) return;
    rule.walkDecls(({ prop, value }) => {
      if (prop === 'display') assert.notEqual(value, 'none', rule.selector);
      if (prop === 'visibility') assert.notEqual(value, 'hidden', rule.selector);
      if (
        prop === 'pointer-events' &&
        rule.selector.includes('.workspace-shortcuts') &&
        rule.selector.endsWith('::before')
      ) {
        assert.equal(value, 'none', rule.selector);
        clickThrough = true;
      }
    });
  });
  assert.ok(clickThrough, 'The capsule decoration must let clicks reach the buttons');
});
