import assert from 'node:assert/strict';

/** Check both the browser preview and Electron with the actual computed styles. */
export async function assertSingleChoiceArrow(page) {
  const controls = await page.locator('select.choice-control:visible').evaluateAll((nodes) =>
    nodes.map((node) => {
      const style = getComputedStyle(node);
      return {
        label: node.getAttribute('aria-label'),
        appearance: style.appearance,
        images: style.backgroundImage.match(/url\(/g)?.length,
        repeat: style.backgroundRepeat,
        pickerHidden:
          !CSS.supports('selector(select::picker-icon)') ||
          getComputedStyle(node, '::picker-icon').display === 'none',
      };
    }),
  );
  assert.ok(controls.some((control) => control.label === '课程状态'));
  for (const { label, appearance, images, repeat, pickerHidden } of controls) {
    assert.equal(appearance, 'none', label);
    assert.equal(images, 1, label);
    assert.equal(repeat, 'no-repeat', label);
    assert.ok(pickerHidden, label);
  }
}
