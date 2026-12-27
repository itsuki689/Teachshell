import { waitForState } from './wait-for-state.mjs';
import { jumpScheduleDate } from './schedule-ui.mjs';
/** Browser plugin not available. Real Electron layout QA with a disposable library. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { undergraduateSectionTimes } from '../shared/timetable.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-week-layout-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'screenshots');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, 'tests/fixtures/Sample-undergraduate.json'), 'utf8'),
);
const { summary } = await repo.importTimetable(sample);
const termID = summary.termID;
await repo.saveTimetableSettings(termID, {
  weekOneMonday: '2026-09-07T00:00:00+08:00',
  weekCount: 16,
  sectionTimes: undergraduateSectionTimes,
});
const meetingID = repo.state.timetableTerms[0].meetings.find(
  (meeting) => meeting.title === '高等数学 A' && meeting.weekday === 1,
).id;
await repo.rescheduleTimetableClass(termID, meetingID, '2026-11-09', {
  date: '2026-11-10',
  startSection: 3,
  sectionCount: 2,
  classroom: '模拟调课教室',
});
await repo.cancelTimetableClass(termID, meetingID, '2026-11-02', '模拟停课记录');
for (const [title, day, start, end] of [
  ['周视图微调计划', '2026-11-16', '10:30', '11:20'],
  ['短时复习', '2026-11-17', '08:00', '08:15'],
  ['项目实践', '2026-11-18', '14:00', '17:00'],
  ['重叠讨论', '2026-11-18', '14:30', '16:30'],
  ['重叠复习', '2026-11-18', '15:00', '16:00'],
  ['末节总结', '2026-11-22', '20:30', '21:20'],
  ['午夜前复习', '2026-11-22', '23:10', '23:50'],
]) {
  await repo.savePlan({
    title,
    startsAt: `${day}T${start}:00+08:00`,
    endsAt: `${day}T${end}:00+08:00`,
    hasExecutionTime: true,
    isAllDay: false,
    repeatRule:
      title === '项目实践' || title.startsWith('重叠')
        ? { frequency: 'weekly', interval: 1 }
        : undefined,
  });
}
await repo.saveAppearance({ appearance: 'light' });
await repo.close();

let app, page;
const checks = [],
  errors = [],
  layouts = [];
const button = (name) => page.getByRole('button', { name, exact: true });
const event = () => page.locator('.timeline-event').filter({ hasText: '周视图微调计划' });
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
async function layout() {
  return page.locator('.timetable-scroll').evaluate((canvas) => {
    const rect = (element) => {
      const box = element.getBoundingClientRect();
      return {
        x: box.x,
        y: box.y,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    const board = canvas.querySelector('.timeline-board');
    const lanes = (selector) =>
      [...canvas.querySelectorAll(selector)].map((day) => {
        const box = rect(day),
          style = getComputedStyle(day);
        return {
          day: day.dataset.day,
          left: box.x + parseFloat(style.borderLeftWidth),
          right: box.right - parseFloat(style.borderRightWidth),
          cards: [...day.querySelectorAll('.timeline-event,.timeline-ghost-event')].map((card) => ({
            title: card.getAttribute('aria-label'),
            kind: card.dataset.kind,
            lane: Number(card.dataset.lane),
            lanes: Number(card.dataset.lanes),
            start: Number(card.dataset.start),
            end: Number(card.dataset.end),
            box: rect(card),
          })),
        };
      });
    return {
      viewport: { width: innerWidth, height: innerHeight },
      canvas: {
        ...rect(canvas),
        clientWidth: canvas.clientWidth,
        clientHeight: canvas.clientHeight,
        scrollWidth: canvas.scrollWidth,
        scrollHeight: canvas.scrollHeight,
        scrollTop: canvas.scrollTop,
        scrollLeft: canvas.scrollLeft,
      },
      board: rect(board),
      days: [...board.querySelectorAll('.timeline-header > .weekday-heading')].map(rect),
      sections: [...board.querySelectorAll('.axis-section')].map(rect),
      labels: [...board.querySelectorAll('.axis-time')].map(rect),
      body: rect(board.querySelector('.timeline-body')),
      lateEvent: rect(board.querySelector('.timeline-event[data-start="1390"]')),
      titles: [...board.querySelectorAll('.timeline-event strong')].map((title) => ({
        text: title.textContent,
        title: rect(title),
        card: rect(title.closest('.timeline-event')),
      })),
      lanes: lanes('.timeline-board .timeline-day'),
      ghostLanes: lanes('.timeline-ghost-board .timeline-ghost-day'),
      selected: board.querySelector('.timeline-event.selected')
        ? {
            card: rect(board.querySelector('.timeline-event.selected')),
            handles: [...board.querySelectorAll('.timeline-resize')].map(rect),
          }
        : null,
      text: canvas.innerText,
    };
  });
}
async function assertFit(name) {
  const info = await layout();
  layouts.push({ name, ...info });
  const { canvas, board, days, sections, labels, body, lateEvent } = info;
  assert.ok(canvas.clientHeight > 200 && canvas.clientWidth > 300, JSON.stringify(info));
  assert.ok(
    canvas.scrollHeight <= canvas.clientHeight + 1,
    `Vertical overflow: ${JSON.stringify(info)}`,
  );
  assert.ok(
    canvas.scrollWidth <= canvas.clientWidth + 1,
    `Horizontal overflow: ${JSON.stringify(info)}`,
  );
  assert.equal(canvas.scrollTop, 0);
  assert.equal(canvas.scrollLeft, 0);
  assert.equal(days.length, 7);
  const inside = (box) =>
    box.x >= canvas.x - 1 &&
    box.right <= canvas.right + 1 &&
    box.y >= canvas.y - 1 &&
    box.bottom <= canvas.bottom + 1 &&
    box.height > 0 &&
    box.width > 0;
  assert.ok(
    [board, body, ...days, sections[0], sections.at(-1), labels[0], labels.at(-1), lateEvent].every(
      inside,
    ),
    `Week or first/last section is clipped: ${JSON.stringify(info)}`,
  );
  assert.ok(info.titles.some(({ text }) => text === '周视图微调计划'));
  for (const { text, title, card } of info.titles) {
    assert.ok(
      title.y >= card.y - 0.5 &&
        title.bottom <= card.bottom + 0.5 &&
        title.x >= card.x - 0.5 &&
        title.right <= card.right + 0.5,
      `Title is clipped by its event card: ${JSON.stringify({ text, title, card })}`,
    );
  }
  assertLaneEdges(info.lanes, name);
  assertLaneEdges(info.ghostLanes, name + '-neighbor');
  if (info.selected?.handles.length) {
    for (const handle of info.selected.handles) {
      assertClose(handle.x, info.selected.card.x, 'Resize handle left edge');
      assertClose(handle.right, info.selected.card.right, 'Resize handle right edge');
    }
  }
  assert.doesNotMatch(info.text, /课程按实际节次时间排列|拖动按\s*10|方向键调整|重叠安排分列显示/);
  assert.equal(await page.locator('.timetable-scroll .timetable-extra').count(), 0);
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
function assertClose(actual, expected, context) {
  assert.ok(Math.abs(actual - expected) <= 0.5, `${context}: ${actual} vs ${expected}`);
}
function assertLaneEdges(days, name) {
  let fixed = 0,
    single = 0,
    overlaps = 0;
  for (const day of days) {
    for (const card of day.cards) {
      if (card.lane === 0)
        assertClose(card.box.x, day.left, `${name}: ${card.title} left grid edge`);
      if (card.lane === card.lanes - 1) {
        assertClose(card.box.right, day.right, `${name}: ${card.title} right grid edge`);
      }
      if (card.kind === 'course' && card.lanes === 1) fixed++;
      if (card.kind === 'plan' && card.lanes === 1) single++;
      for (const next of day.cards) {
        if (
          next.lane === card.lane + 1 &&
          next.lanes === card.lanes &&
          next.start < card.end &&
          card.start < next.end
        ) {
          assertClose(card.box.right, next.box.x, `${name}: neighboring overlap cards`);
          overlaps++;
        }
      }
    }
  }
  assert.ok(
    fixed > 0 && overlaps > 0,
    `${name}: fixture must exercise fixed and overlapping cards`,
  );
  if (!name.endsWith('-neighbor'))
    assert.ok(single > 0, `${name}: fixture must exercise solo plans`);
}
async function captureEdges(name) {
  for (const [kind, selector] of [
    ['solo', '.timeline-day[data-day="2026-11-16"]'],
    ['overlap', '.timeline-day[data-day="2026-11-18"]'],
  ]) {
    const day = await page.locator(selector).boundingBox();
    const card = await page
      .locator(selector + ' .timeline-event')
      .filter({
        hasText: kind === 'solo' ? '周视图微调计划' : '项目实践',
      })
      .boundingBox();
    await page.screenshot({
      path: path.join(evidence, `week-edge-${name}-${kind}.png`),
      clip: {
        x: Math.floor(day.x - 8),
        y: Math.floor(card.y - 12),
        width: Math.ceil(day.width + 32),
        height: Math.ceil(card.height + 24),
      },
    });
  }
}
async function capture(name) {
  await page.mouse.move(10, 40);
  await page.screenshot({ path: path.join(evidence, `week-layout-${name}.png`) });
}
async function waitTime(start, end) {
  await page.waitForFunction(
    ({ start, end }) => {
      const card = document.querySelector('.timeline-event.selected');
      return (
        card?.getAttribute('data-start') === String(start) &&
        card?.getAttribute('data-end') === String(end)
      );
    },
    { start, end },
  );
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
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await page.locator('.timeline-board').waitFor();
  await jumpScheduleDate(page, '2026-11-16');
  await event().waitFor();
  for (const [width, height] of [
    [1260, 800],
    [1020, 680],
    [1440, 900],
  ]) {
    await check(
      `${width}x${height}: full week fits without horizontal or vertical canvas scrolling`,
      async () => {
        await app.evaluate(
          ({ BrowserWindow }, bounds) => {
            const window = BrowserWindow.getAllWindows()[0];
            window.setBounds(bounds);
            window.show();
            window.focus();
          },
          { width, height },
        );
        // The grid's ResizeObserver updates minute geometry in the following frame.
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        await capture(`${width}x${height}`);
        await captureEdges(`${width}x${height}`);
        await assertFit(`${width}x${height}`);
        const canvas = await page.locator('.timetable-scroll').boundingBox();
        await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
        await page.mouse.wheel(0, 240);
        await page.evaluate(() => new Promise(requestAnimationFrame));
        await assertFit(`${width}x${height}-wheel`);
      },
    );
  }
  await check(
    'Small window selection, minute adjustment and undo preserve the fixed week canvas',
    async () => {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await event().click();
      await button('开始推迟1分钟').click();
      await waitTime(631, 680);
      await assertFit('small-selected-adjusted');
      await capture('small-selected-adjusted');
      await button('撤销计划修改').click();
      await waitTime(630, 680);
      await assertFit('small-selected-undone');
      const current = await page.evaluate(() => window.teachshelf.snapshot());
      assert.equal(current.state.timetableTerms[0].reschedules.length, 1);
      assert.equal(current.state.timetableTerms[0].cancellations.length, 1);
      assert.ok(
        current.state.timetableTerms[0].meetings.some((meeting) => meeting.title === '自主研习'),
      );
      assert.ok(
        await page
          .locator('.schedule-options')
          .getByRole('button', { name: '查看未定时课程 自主研习', exact: true })
          .count(),
      );
      await capture('small-selected-undone');
    },
  );
  await check(
    'Collapsing the week panel widens all seven days and preserves selection',
    async () => {
      const before = await layout();
      const panel = page.locator('.schedule-options');
      assert.equal(
        await button('收起计划面板').getAttribute('aria-controls'),
        await panel.getAttribute('id'),
      );
      await button('收起计划面板').click();
      await panel.waitFor({ state: 'hidden' });
      assert.equal(await button('展开计划面板').getAttribute('aria-expanded'), 'false');
      await assertFit('small-panel-collapsed');
      const after = await layout();
      assert.ok(after.days.every((day, index) => day.width > before.days[index].width + 20));
      await capture('small-panel-collapsed');
      await button('展开计划面板').press('Enter');
      await panel.waitFor();
      assert.equal(await button('收起计划面板').getAttribute('aria-expanded'), 'true');
      await waitTime(630, 680);
      assertClose((await layout()).canvas.width, before.canvas.width, 'Restored week width');
    },
  );
  await check(
    'Twelve sections and late Sunday activity remain inside the small week canvas',
    async () => {
      await page.evaluate(
        async ({ termID, sectionTimes }) => {
          await window.teachshelf.saveTimetableSettings(termID, {
            weekOneMonday: '2026-09-07T00:00:00+08:00',
            weekCount: 16,
            sectionTimes,
          });
        },
        {
          termID,
          sectionTimes: [
            ...undergraduateSectionTimes,
            { section: 12, startMinute: 1320, endMinute: 1380 },
          ],
        },
      );
      await page.waitForFunction(
        () => document.querySelectorAll('.timeline-board .axis-section').length === 12,
      );
      await assertFit('small-twelve-sections');
      await capture('small-twelve-sections');
    },
  );
  await check(
    'Moved history remains usable in the inspector without moving the week canvas',
    async () => {
      const history = page.locator('.schedule-options .timetable-history');
      await history.locator('summary').click();
      assert.equal(
        await history.getByRole('button', { name: '还原调课', exact: true }).isVisible(),
        true,
      );
      assert.equal(
        await history.getByRole('button', { name: '恢复课程', exact: true }).isVisible(),
        true,
      );
      await history.getByRole('button', { name: '恢复课程', exact: true }).click();
      await waitForState(
        page,
        async () =>
          (await window.teachshelf.snapshot()).state.timetableTerms[0].cancellations.length === 0,
      );
      await assertFit('small-history-restored');
      await button('撤销上次课表修改').click();
      await waitForState(
        page,
        async () =>
          (await window.teachshelf.snapshot()).state.timetableTerms[0].cancellations.length === 1,
      );
      await assertFit('small-history-undone');
      await capture('small-history-undone');
    },
  );
  await check(
    'Drag creation preview fills its column and Escape preserves the library',
    async () => {
      const before = (await page.evaluate(() => window.teachshelf.snapshot())).state.tasks.length;
      const day = page.locator('.timeline-day[data-day="2026-11-21"]');
      const box = await day.boundingBox();
      const start = await day.locator('.timeline-rule[data-minute="840"]').boundingBox();
      const end = await day.locator('.timeline-rule[data-minute="900"]').boundingBox();
      await page.mouse.move(box.x + box.width / 2, start.y + 3);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, end.y + 3, { steps: 8 });
      await day.locator('.creation-preview').waitFor();
      const preview = await day.locator('.creation-preview').boundingBox();
      const border = await day.evaluate((node) =>
        parseFloat(getComputedStyle(node).borderLeftWidth),
      );
      assertClose(preview.x, box.x + border, 'Creation preview left grid edge');
      assertClose(preview.x + preview.width, box.x + box.width, 'Creation preview right grid edge');
      await page.screenshot({ path: path.join(evidence, 'week-edge-creation-preview.png') });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await day.locator('.creation-preview').waitFor({ state: 'detached' });
      assert.equal(
        (await page.evaluate(() => window.teachshelf.snapshot())).state.tasks.length,
        before,
      );
      await assertFit('small-creation-cancelled');
    },
  );
  await check('Dark appearance preserves card edges and selected resize handles', async () => {
    await button('切换深色外观').click();
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.theme === 'dark' &&
        !document.querySelector('.appearance-curtain'),
    );
    await event().click();
    await assertFit('small-dark-selected');
    assert.equal((await layout()).selected.handles.length, 2);
    await capture('small-dark-selected');
    await captureEdges('small-dark');
  });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, 'week-layout-results.json'),
    JSON.stringify({ checks, errors, layouts }, null, 2),
  );
  console.log(JSON.stringify({ passed: checks.length, evidence, root }));
} catch (error) {
  if (page) await capture('failure').catch(() => {});
  await fs.writeFile(
    path.join(evidence, 'week-layout-results.json'),
    JSON.stringify({ checks, errors, layouts, failure: String(error) }, null, 2),
  );
  console.error(JSON.stringify({ evidence, root, errors }));
  throw error;
} finally {
  if (app) await app.close();
}
