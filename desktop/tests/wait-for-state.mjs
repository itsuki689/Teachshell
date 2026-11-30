/** Electron IPC predicates return promises; poll their resolved value in Node. */
export async function waitForState(page, predicate, argument, options = {}) {
  const deadline = Date.now() + (options.timeout ?? 10000);
  while (Date.now() < deadline) {
    if (await page.evaluate(predicate, argument)) return;
    await page.waitForTimeout(40);
  }
  throw new Error('Timed out waiting for the committed application state');
}
