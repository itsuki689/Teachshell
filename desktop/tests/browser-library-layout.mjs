import assert from 'node:assert/strict';

export async function checkLibraryLayout(page) {
  const viewport = page.viewportSize();
  const canvas = page.locator('.material-canvas');
  const date = page.getByRole('columnheader', { name: '添加日期' });
  const dateValue = page
    .locator('.materials-table tbody tr[data-browser-id] td:nth-child(5)')
    .first();
  async function checkColumns(visible) {
    const { clientWidth, scrollWidth } = await canvas.evaluate((el) => ({
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
    }));
    assert.equal(scrollWidth, clientWidth, 'The material list must fit its scrollport');
    assert.equal(await date.isVisible(), visible, 'Date header at ' + clientWidth + 'px');
    assert.equal(await dateValue.isVisible(), visible, 'Date value at ' + clientWidth + 'px');
  }

  try {
    // The browser can be narrower than the minimum Electron window.
    await page.setViewportSize({ ...viewport, width: 900 });
    const full = await canvas.boundingBox();
    await page.getByRole('button', { name: '资料信息', exact: true }).click();
    await page.locator('.material-inspector-drawer').waitFor();
    await checkColumns(false);
    await page.keyboard.press('Escape');
    await page.locator('.material-inspector-drawer').waitFor({ state: 'detached' });
    assert.deepEqual(await canvas.boundingBox(), full);
    await checkColumns(true);
    console.log('PASS Date column follows the available list width when the inspector closes');

    // Drag back to the same spot on the grip, right at the compact table threshold.
    await page.setViewportSize({ ...viewport, width: 870 });
    const handle = page.getByRole('separator', { name: '调整侧栏宽度' });
    const { x, y, width } = await handle.boundingBox();
    const start = x + Math.floor(width / 2);
    const before = await canvas.boundingBox();
    await checkColumns(false);
    await page.mouse.move(start, y + 30);
    await page.mouse.down();
    await page.mouse.move(start - 60, y + 30, { steps: 3 });
    await checkColumns(true);
    await page.mouse.move(start, y + 30, { steps: 3 });
    await page.mouse.up();
    assert.deepEqual(await canvas.boundingBox(), before);
    await checkColumns(false);
    console.log('PASS Dragging the sidebar back restores the exact table width and columns');
  } finally {
    await page.setViewportSize(viewport);
  }
}
