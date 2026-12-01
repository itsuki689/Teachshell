/** Real Electron rendering with an isolated library; no personal data. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { undergraduateSectionTimes } from '../shared/timetable.ts';
import { jumpScheduleDate } from './schedule-ui.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-schedule-presentation-')),
);
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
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
for (const input of [
  {
    title: '已完成的课堂阅读',
    startsAt: '2026-11-17T09:00:00+08:00',
    endsAt: '2026-11-17T11:00:00+08:00',
    location: '图书馆 A-301',
    completedAt: '2026-11-17T11:00:00+08:00',
  },
  {
    title: '可以拖动的活动',
    startsAt: '2026-11-17T14:00:00+08:00',
    endsAt: '2026-11-17T15:00:00+08:00',
    content: '需要准备教材和实验报告',
    location: '教 120',
  },
  { title: '全天研讨', startsAt: '2026-11-16T00:00:00+08:00', isAllDay: true, showInMonth: true },
  {
    title: '报告截止',
    startsAt: '2026-11-16T09:00:00+08:00',
    deadline: '2026-11-16T18:00:00+08:00',
    hasExecutionTime: false,
  },
])
  await repo.savePlan({
    isAllDay: false,
    hasExecutionTime: true,
    completionRequired: true,
    ...input,
  });
await repo.saveAppearance({ appearance: 'light' });
await repo.close();
let app, page;
const errors = [],
  checks = [];
const button = (name) => page.getByRole('button', { name, exact: true });
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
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
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await jumpScheduleDate(page, '2026-11-16');
  await check('Separate all-day and deadline markers navigate to their day sections', async () => {
    await button('2026-11-16 全天安排，查看日程').click();
    await page.locator('.schedule-day-view [data-section="allDay"]').waitFor();
    assert.equal(await page.locator('.schedule-workspace').getAttribute('data-view'), 'agenda');
    await button('查看课表').click();
    await button('2026-11-16 DDL，查看日程').click();
    await page.locator('.schedule-day-view [data-section="deadlines"]').waitFor();
    await button('查看课表').click();
  });
  await check(
    'Completed weekly cards retain status and prioritize location; fixed courses stay locked',
    async () => {
      const card = page.locator('.timeline-event').filter({ hasText: '已完成的课堂阅读' });
      assert.match(
        await card.locator('strong').evaluate((el) => getComputedStyle(el).textDecorationLine),
        /line-through/,
      );
      assert.equal(await card.locator('.card-location').innerText(), '图书馆 A-301');
      assert.equal(await card.locator('.card-time').count(), 0);
      await page.locator('.timeline-event[data-kind="course"]').first().click();
      assert.equal(await page.locator('.timeline-event.selected').count(), 0);
      await page.screenshot({ path: path.join(evidence, 'schedule-week.png') });
    },
  );
  await check(
    'Dragging lifts a pointer-following preview; Escape and reduced motion preserve semantics',
    async () => {
      const before = await page.evaluate(() => window.teachshelf.snapshot());
      const card = page.locator('.timeline-event').filter({ hasText: '可以拖动的活动' });
      const box = await card.boundingBox();
      await page.mouse.move(box.x + 20, box.y + 15);
      await page.mouse.down();
      await page.mouse.move(box.x + 42, box.y + 40, { steps: 4 });
      await page.locator('.timeline-drag-preview').waitFor();
      assert.notEqual(
        await page
          .locator('.timeline-drag-preview')
          .evaluate((el) => getComputedStyle(el).transform),
        'none',
      );
      await page.screenshot({ path: path.join(evidence, 'schedule-drag.png') });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal(
        (await page.evaluate(() => window.teachshelf.snapshot())).revision,
        before.revision,
      );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.mouse.move(box.x + 20, box.y + 15);
      await page.mouse.down();
      await page.mouse.move(box.x + 42, box.y + 40, { steps: 4 });
      await page.locator('.timeline-drag-preview').waitFor();
      assert.equal(
        await page
          .locator('.timeline-drag-preview')
          .evaluate((el) => getComputedStyle(el).transform),
        'none',
      );
      assert.equal(
        await page
          .locator('.timeline-drop')
          .evaluate((el) => getComputedStyle(el).transitionDuration),
        '0s',
      );
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await card.click();
      const originalHeight = await card.evaluate((el) => el.offsetHeight);
      const handle = page.getByRole('button', {
        name: '调整结束边界 可以拖动的活动',
        exact: true,
      });
      const handleBox = await handle.boundingBox();
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 3);
      await page.mouse.down();
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 24, { steps: 4 });
      assert.ok(await card.evaluate((el, height) => el.offsetHeight > height, originalHeight));
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.waitForFunction(
        ({ height }) => {
          const el = [...document.querySelectorAll('.timeline-event')].find((item) =>
            item.textContent.includes('可以拖动的活动'),
          );
          return (
            el &&
            Math.abs(el.getBoundingClientRect().height - height) < 1 &&
            !el.getAnimations().length
          );
        },
        { height: originalHeight },
      );
      assert.equal(
        (await page.evaluate(() => window.teachshelf.snapshot())).revision,
        before.revision,
      );
    },
  );
  await check(
    'Plan list is a sheet with execution times, overdue feedback and multi-selection summary',
    async () => {
      await button('计划列表视图').click();
      const list = page.getByRole('dialog', { name: '计划列表', exact: true });
      await list.waitFor();
      assert.equal((await list.boundingBox()).width, 900);
      const row = list.locator('.plan-row').filter({ hasText: '可以拖动的活动' });
      assert.match(await row.locator('.plan-date').first().innerText(), /14:00/);
      assert.equal(
        await list.locator('.plan-row').filter({ hasText: '报告截止' }).locator('.overdue').count(),
        1,
      );
      await list.getByLabel('选择计划 可以拖动的活动', { exact: true }).check();
      await list.getByLabel('选择计划 报告截止', { exact: true }).check();
      await list.getByRole('heading', { name: '已选择 2 项计划' }).waitFor();
      await list.getByRole('button', { name: '完成', exact: true }).click();
    },
  );
  await check(
    'Short wide month cells retain a title; undated terms remain a seven-column grid and can be copied',
    async () => {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1440, height: 680 }),
      );
      await button('计划月历视图').click();
      const cell = page.locator('.month-day[data-date="2026-11-16"]');
      await cell.waitFor();
      // The first render precedes ResizeObserver's compact-cell update.
      await page.waitForFunction(
        () =>
          document.querySelectorAll('.month-day[data-date="2026-11-16"] .month-event').length === 1,
      );
      assert.equal(await cell.locator('.month-event:visible').count(), 1);
      await button('查看课表').click();
      await page.evaluate(
        (id) => window.teachshelf.saveTimetableSettings(id, { weekOneMonday: null }),
        summary.termID,
      );
      await page.getByLabel('课表周次', { exact: true }).selectOption('2');
      await page.locator('.timeline-event[data-event-id^="virtual-"]').first().waitFor();
      assert.equal(await page.locator('.timeline-board .timeline-day').count(), 7);
      assert.equal(await button('拍摄课表并复制 PNG').isEnabled(), true);
      assert.equal(await button('跳转到日期').isDisabled(), true);
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      assert.equal(
        await page
          .locator('.timetable-scroll')
          .evaluate(
            (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
          ),
        true,
      );
      const bar = await page.locator('.schedule-datebar').boundingBox(),
        create = await button('新建计划').boundingBox();
      assert.ok(create.x >= bar.x && create.x + create.width <= bar.x + bar.width);
      await page.screenshot({ path: path.join(evidence, 'schedule-undated-small.png') });
    },
  );
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, rendererErrors: errors, evidence }));
} catch (error) {
  console.error('RENDERER ERRORS', errors);
  await page
    ?.screenshot({ path: path.join(evidence, 'schedule-presentation-failure.png') })
    .catch(() => {});
  throw error;
} finally {
  await app?.close();
}
