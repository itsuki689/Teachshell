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
  } finally {
    await page.setViewportSize(viewport);
  }
}
