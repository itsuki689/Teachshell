/** Real Electron week navigation; isolated library, no personal data. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { undergraduateSectionTimes } from '../shared/timetable.ts';
import { jumpScheduleDate, selectedScheduleDate, selectScheduleMode } from './schedule-ui.mjs';
import { waitForState } from './wait-for-state.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-week-navigation-')),
);
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || '/tmp/teachshell-0.3.14-calendar';
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, '../Resources/Timetable/Sample-undergraduate.json'), 'utf8'),
);
const { summary } = await repo.importTimetable(sample);
await repo.saveTimetableSettings(summary.termID, {
  weekOneMonday: '2026-09-07T00:00:00+08:00',
  weekCount: 20,
  sectionTimes: undergraduateSectionTimes,
});
await repo.savePlan({
  title: '可选中的活动',
  startsAt: '2026-11-17T14:00:00+08:00',
  endsAt: '2026-11-17T15:30:00+08:00',
  hasExecutionTime: true,
  isAllDay: false,
});
await repo.savePlan({
  title: '仍可查看的待安排计划',
  startsAt: '2026-11-17T00:00:00+08:00',
  hasExecutionTime: false,
});
await repo.saveAppearance({ appearance: 'light', animateWeekNavigation: true });
await repo.close();
let app, page;
const errors = [],
  checks = [];
const button = (name) => page.getByRole('button', { name, exact: true });
const workspace = () => page.locator('.schedule-workspace');
const selectedDay = () => workspace().getAttribute('data-selected-day');
async function check(name, fn) {
  if (process.env.TEACHSHELF_CHECK_FILTER && !name.includes(process.env.TEACHSHELF_CHECK_FILTER))
    return;
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
async function phase(type) {
  await page.evaluate(() => {
    window.phaseReceived = false;
    window.phaseRelease?.();
    window.phaseRelease = window.teachshelf.onScrollPhase(() => {
      window.phaseReceived = true;
    });
  });
  await app.evaluate(
    ({ BrowserWindow }, type) =>
      BrowserWindow.getAllWindows()[0].webContents.emit('input-event', {}, { type }),
    type,
  );
  await page.waitForFunction(() => window.phaseReceived);
}
async function wheel(dx, dy = 0) {
  await page.locator('.timeline-day').first().dispatchEvent('wheel', {
    deltaX: dx,
    deltaY: dy,
    deltaMode: 0,
    bubbles: true,
    cancelable: true,
  });
}
async function flick(dx, dy = 0) {
  await phase('gestureScrollBegin');
  await wheel(dx, dy);
  await wheel(dx, dy);
  await phase('gestureScrollEnd');
  await settled();
}
async function settled() {
  await page.waitForFunction(() => {
    const strip = document.querySelector('.week-strip');
    return (
      strip &&
      !strip.getAnimations().length &&
      Math.abs(new DOMMatrixReadOnly(getComputedStyle(strip).transform).m41) < 0.5
    );
  });
}
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setBounds({ width: 1260, height: 800 });
    w.show();
    w.focus();
  });
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await check(
    'Legacy course-list preference is ignored and a new week has no selected date',
    async () => {
      await page.evaluate(() =>
        localStorage.setItem(
          'teachshell.display-preferences.v1',
          JSON.stringify({ scheduleMode: 'week', timetableMode: 'list' }),
        ),
      );
      await page.reload();
      await page.waitForSelector('.app-body');
      await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
      await page.locator('.timeline-board').waitFor();
      assert.equal(await button('课表课程列表').count(), 0);
      assert.equal(await button('课表时间网格').count(), 0);
      assert.equal(await page.locator('.timeline-board .timeline-day').count(), 7);
      assert.equal(await selectedDay(), '');
      await page.getByText('选择日期查看安排。', { exact: true }).waitFor();
      await page
        .getByRole('complementary', { name: '计划概览', exact: true })
        .getByText('仍可查看的待安排计划', { exact: true })
        .waitFor();
      await page.screenshot({ path: path.join(evidence, 'week-default-unselected.png') });
    },
  );
  await check(
    'Navigation preserves the anchor weekday without selecting Monday; headers and Escape are explicit',
    async () => {
      await jumpScheduleDate(page, '2026-11-17');
      assert.equal(await selectedDay(), '2026-11-17');
      await button('下一周').click();
      await settled();
      assert.equal(await selectedScheduleDate(page), '2026-11-24');
      assert.equal(await selectedDay(), '');
      assert.equal(await page.locator('.weekday-heading.selected').count(), 0);
      await button('选择日期 2026-11-26').click();
      assert.equal(await selectedDay(), '2026-11-26');
      await page.keyboard.press('Escape');
      assert.equal(await selectedDay(), '');
      assert.equal(await selectedScheduleDate(page), '2026-11-26');
      await button('下一周').click();
      await settled();
      assert.equal(await selectedScheduleDate(page), '2026-12-03');
      assert.equal(await selectedDay(), '');
    },
  );
  await check(
    'Blank click clears the event while the disabled quick-create setting remains respected',
    async () => {
      await jumpScheduleDate(page, '2026-11-17');
      const card = page.locator('.timeline-event').filter({ hasText: '可选中的活动' });
      await card.click();
      assert.equal(await selectedDay(), '2026-11-17');
      await page.getByLabel('允许快捷添加计划', { exact: true }).uncheck();
      await waitForState(
        page,
        async () => (await window.teachshelf.snapshot()).state.allowQuickPlans === false,
      );
      const before = await page.evaluate(() => window.teachshelf.snapshot());
      await card.click();
      await page.keyboard.press('Escape');
      await page.keyboard.press('ArrowDown');
      assert.equal(
        (await page.evaluate(() => window.teachshelf.snapshot())).revision,
        before.revision,
      );
      await card.click();
      await page
        .locator('.timeline-day[data-day="2026-11-21"]')
        .click({ position: { x: 15, y: 20 } });
      assert.equal(await selectedDay(), '');
      assert.equal(await page.locator('.timeline-event.selected').count(), 0);
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(
        (await page.evaluate(() => window.teachshelf.snapshot())).revision,
        before.revision,
      );
      await page.getByLabel('允许快捷添加计划', { exact: true }).check();
    },
  );
  await check(
    'A short contact flick changes one week; trailing inertia and vertical wheel cannot turn another',
    async () => {
      await jumpScheduleDate(page, '2026-11-17');
      for (let i = 0; i < 4; i++) await wheel(0, 24);
      assert.equal(await workspace().getAttribute('data-view'), 'week');
      await flick(18);
      assert.equal(await selectedScheduleDate(page), '2026-11-24');
      assert.equal(await selectedDay(), '');
      await page.waitForTimeout(180);
      for (let i = 0; i < 6; i++) await wheel(40);
      await page.waitForTimeout(180);
      assert.equal(await selectedScheduleDate(page), '2026-11-24');
      await phase('gestureScrollBegin');
      await wheel(18);
      await wheel(18);
      await phase('gestureFlingStart');
      await settled();
      assert.equal(await selectedScheduleDate(page), '2026-12-01');
      for (let i = 0; i < 6; i++) await wheel(40);
      await phase('gestureScrollEnd');
      assert.equal(await selectedScheduleDate(page), '2026-12-01');
      await flick(4, 20);
      assert.equal(await selectedScheduleDate(page), '2026-12-01');
      assert.equal(await workspace().getAttribute('data-view'), 'week');
      await page.screenshot({ path: path.join(evidence, 'week-after-short-flick.png') });
    },
  );
  await check(
    'Real Chromium horizontal contacts still produce phases after wheel prevention and turn only one week',
    async () => {
      await page.reload();
      await page.waitForSelector('.app-body');
      await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
      await jumpScheduleDate(page, '2026-11-17');
      await app.evaluate(({ BrowserWindow }) => {
        globalThis.weekInputTrace = [];
        BrowserWindow.getAllWindows()[0].webContents.on('input-event', (_event, input) => {
          if (globalThis.weekInputTrace.length < 300) globalThis.weekInputTrace.push({ ...input });
        });
      });
      await page.evaluate(() => {
        window.weekWheelTrace = [];
        window.weekPhaseTrace = [];
        window.weekContactTrace = [];
        document.addEventListener(
          'wheel',
          (event) => {
            const sample = {
              dx: event.deltaX,
              dy: event.deltaY,
              time: performance.now(),
              mode: event.deltaMode,
              trusted: event.isTrusted,
            };
            window.weekWheelTrace.push(sample);
            window.weekContactTrace.push({ kind: 'wheel', ...sample });
          },
          { capture: true, passive: true },
        );
        window.weekTraceRelease = window.teachshelf.onScrollPhase((phase) => {
          window.weekPhaseTrace.push(phase);
          const strip = document.querySelector('.week-strip');
          window.weekContactTrace.push({
            kind: 'phase',
            phase,
            time: performance.now(),
            width: strip.clientWidth,
            translation: new DOMMatrixReadOnly(getComputedStyle(strip).transform).m41,
          });
        });
      });
      const cdp = await page.context().newCDPSession(page);
      try {
        const box = await page.locator('.week-viewport').boundingBox();
        const chrome = await page.locator('[data-toolbar-action=settings]').boundingBox();
        const captureChrome = () =>
          app.evaluate(
            async ({ BrowserWindow }, rect) => {
              const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect);
              return image.toBitmap().toString('base64');
            },
            {
              x: Math.ceil(chrome.x + 5),
              y: Math.ceil(chrome.y + 5),
              width: Math.floor(chrome.width - 10),
              height: Math.floor(chrome.height - 10),
            },
          );
        const chromeBefore = await captureChrome();
        await cdp.send('Input.synthesizeScrollGesture', {
          x: box.x + box.width * 0.7,
          y: box.y + box.height * 0.5,
          xDistance: -42,
          yDistance: 0,
          speed: 1800,
          gestureSourceType: 'mouse',
          preventFling: true,
        });
        const chromeDuring = await captureChrome();
        await settled();
        const first = await selectedScheduleDate(page);
        await cdp.send('Input.synthesizeScrollGesture', {
          x: box.x + box.width * 0.7,
          y: box.y + box.height * 0.5,
          xDistance: 42,
          yDistance: 0,
          speed: 1800,
          gestureSourceType: 'mouse',
          preventFling: true,
        });
        await settled();
        const trace = {
          native: await app.evaluate(() => globalThis.weekInputTrace),
          renderer: await page.evaluate(() => ({
            wheels: window.weekWheelTrace,
            phases: window.weekPhaseTrace,
            contact: window.weekContactTrace,
          })),
          first,
          final: await selectedScheduleDate(page),
          chromeUnchanged: chromeDuring === chromeBefore,
        };
        await fs.writeFile(
          path.join(evidence, 'week-native-contact-trace.json'),
          JSON.stringify(trace, null, 2),
        );
        assert.equal(first, '2026-11-24');
        assert.equal(trace.final, '2026-11-17');
        assert.equal(trace.chromeUnchanged, true, 'The fixed toolbar never moves with the week');
        assert.ok(trace.renderer.phases.filter((phase) => phase === 'begin').length >= 2);
        assert.equal(await selectedDay(), '');
      } finally {
        await page.evaluate(() => window.weekTraceRelease?.());
        await cdp.detach();
      }
    },
  );
  await check(
    'A new gesture resumes the presented animation offset without snapping to zero',
    async () => {
      await button('下一周').click();
      const presented = await page.locator('.week-strip').evaluate((el) => {
        const animation = el.getAnimations()[0];
        if (!animation) throw new Error('Expected week slide animation');
        animation.pause();
        animation.currentTime = 70;
        return new DOMMatrixReadOnly(getComputedStyle(el).transform).m41;
      });
      await phase('gestureScrollBegin');
      await wheel(-9);
      const continued = await page
        .locator('.week-strip')
        .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41);
      assert.ok(Math.abs(continued - presented - 12.6) < 1.5, `${presented} → ${continued}`);
      await phase('gestureScrollEnd');
      await settled();
    },
  );
  await check('Horizontal contact on month or agenda never changes its date anchor', async () => {
    const anchor = await selectedScheduleDate(page);
    for (const name of ['计划月历视图', '计划日程视图']) {
      await selectScheduleMode(page, name);
      await phase('gestureScrollBegin');
      for (let i = 0; i < 6; i++)
        await page.locator('.month-board,.schedule-day-view').dispatchEvent('wheel', {
          deltaX: 45,
          deltaY: 0,
          deltaMode: 0,
          bubbles: true,
          cancelable: true,
        });
      await phase('gestureScrollEnd');
      assert.equal(await selectedScheduleDate(page), anchor);
    }
    await selectScheduleMode(page, '查看课表');
    await selectScheduleMode(page, '计划月历视图');
    await phase('gestureScrollBegin');
    for (let i = 0; i < 6; i++)
      await page.locator('.month-board').dispatchEvent('wheel', {
        deltaX: 45,
        deltaMode: 0,
        bubbles: true,
        cancelable: true,
      });
    await selectScheduleMode(page, '查看课表');
    await phase('gestureScrollEnd');
    assert.equal(await selectedScheduleDate(page), anchor);
  });
  await check(
    'Undated week boundaries resist a flick; reduced motion and minimum size remain usable',
    async () => {
      await page.evaluate(
        (id) => window.teachshelf.saveTimetableSettings(id, { weekOneMonday: null }),
        summary.termID,
      );
      await page.getByLabel('课表周次', { exact: true }).selectOption('1');
      const anchor = await selectedScheduleDate(page);
      await flick(-18);
      assert.equal(await page.getByLabel('课表周次', { exact: true }).inputValue(), '1');
      await flick(18);
      assert.equal(await page.getByLabel('课表周次', { exact: true }).inputValue(), '2');
      assert.equal(await selectedScheduleDate(page), anchor);
      assert.equal(await selectedDay(), '');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await button('下一周').click();
      assert.equal(
        await page.locator('.week-strip').evaluate((el) => el.getAnimations().length),
        0,
      );
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.waitForFunction(() => {
        const el = document.querySelector('.timetable-scroll');
        return el && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
      });
      await page.screenshot({ path: path.join(evidence, 'week-minimum-unselected.png') });
    },
  );
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, rendererErrors: errors, evidence }));
} catch (error) {
  console.error('Renderer errors:', errors);
  await page
    ?.screenshot({ path: path.join(evidence, 'week-navigation-failure.png') })
    .catch(() => {});
  throw error;
} finally {
  await app?.close();
}
