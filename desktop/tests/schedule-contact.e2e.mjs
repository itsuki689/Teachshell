/** Browser plugin not available. Real Electron + isolated library; native IPC replay. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { jumpScheduleDate, selectedScheduleDate, selectScheduleMode } from './schedule-ui.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-contact-ui-')));
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, '../Resources/Timetable/Sample-undergraduate.json'), 'utf8'),
);
const { summary } = await repo.importTimetable(sample);
await repo.saveTimetableSettings(summary.termID, {
  weekOneMonday: '2026-09-07T00:00:00+08:00',
  weekCount: 20,
});
await repo.saveAppearance({ animateWeekNavigation: true });
await repo.close();
const app = await _electron.launch({
  executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
  args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
  cwd: desktop,
  env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
});
const errors = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  assert.match(await page.title(), /Teachshell/);
  assert.match(page.url(), /index.html$/);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.show();
    w.focus();
  });
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await jumpScheduleDate(page, '2026-12-01');
  await page.evaluate(() => {
    window.contactTimes = [];
    window.animationTimes = [];
    window.teachshelf.onScrollContact((s) => {
      window.contactTimes.push({ ...s, delivered: performance.now() });
    });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (this.classList.contains('week-strip'))
        window.animationTimes.push({ time: performance.now(), frames, options });
      return animate.call(this, frames, options);
    };
  });
  let clock = 1000;
  async function contact(phase, deltaX = 0, overrides = {}) {
    const box = await page
      .locator('.timetable-scroll,.month-board,.schedule-day-view')
      .first()
      .boundingBox();
    const event = {
      phase,
      deltaX,
      deltaY: 0,
      timestamp: (clock += 10),
      momentum: 0,
      eligible: true,
      inverted: true,
      x: box.x + box.width / 2,
      y: box.y + 80,
      ...overrides,
    };
    await app.evaluate(
      ({ BrowserWindow }, event) =>
        BrowserWindow.getAllWindows()[0].webContents.send('teachshelf:scroll-contact', event),
      event,
    );
    await page.waitForFunction(
      (stamp) => window.contactTimes.some((s) => s.timestamp === stamp),
      event.timestamp,
    );
  }
  const settled = () =>
    page.waitForFunction(() => {
      const strip = document.querySelector('.week-strip');
      return (
        !strip.getAnimations().length &&
        Math.abs(new DOMMatrixReadOnly(getComputedStyle(strip).transform).m41) < 0.5
      );
    });
  // A real 26 px finger flick; don't wait for Chromium's delayed gestureScrollEnd.
  await contact(1, -13);
  await contact(4, -13);
  await contact(8);
  await page.waitForFunction(() => window.animationTimes.length > 0);
  assert.equal(await selectedScheduleDate(page), '2026-12-08');
  const delay = await page.evaluate(
    () => window.animationTimes[0].time - window.contactTimes.find((s) => s.phase === 8).delivered,
  );
  assert.ok(delay < 60, `Release-to-settle delay ${delay} ms`);
  // Replay decaying inertia and the late Chromium end. Neither may shift again.
  for (let i = 0; i < 25; i++) await contact(0, -12 / (i + 1), { momentum: i ? 4 : 1 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.emit(
      'input-event',
      {},
      { type: 'gestureScrollEnd' },
    ),
  );
  await settled();
  assert.equal(await selectedScheduleDate(page), '2026-12-08');
  assert.equal(await page.locator('.schedule-workspace').getAttribute('data-selected-day'), '');
  console.log('PASS Contact ends immediately, inertia ignored, no implicit day selection', {
    delay,
  });
  await contact(1, 13);
  await contact(4, 13);
  await contact(8);
  await settled();
  assert.equal(await selectedScheduleDate(page), '2026-12-01');
  console.log('PASS A new reversed contact still changes exactly one week');
  await contact(1, -13);
  await contact(4, -13);
  clock += 300;
  await contact(8);
  await settled();
  assert.equal(await selectedScheduleDate(page), '2026-12-01');
  await contact(1, -30);
  await contact(16);
  await settled();
  assert.equal(await selectedScheduleDate(page), '2026-12-01');
  console.log('PASS Stationary release and cancelled contacts cannot commit a week');
  // A native vertical contact can change mode once; its momentum cannot change it twice.
  await contact(1, 0, { deltaY: 40 });
  await contact(4, 0, { deltaY: 40 });
  await page.waitForSelector('.schedule-day-view');
  await contact(8);
  await contact(0, 0, { momentum: 1, deltaY: 200 });
  assert.equal(await page.locator('.schedule-day-view').count(), 1);
  await selectScheduleMode(page, '查看课表');
  await settled();
  console.log('PASS Vertical contact changes mode once, preserving momentum isolation');
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: path.join(root, 'contact.png') });
  console.log(JSON.stringify({ root, releaseDelay: delay, rendererErrors: errors }));
} finally {
  await app.close();
}
