import { jumpScheduleDate, selectedScheduleDate } from './schedule-ui.mjs';
/** Browser plugin not available. Synthetic data, real Electron UI and guarded IPC.
 * Native phases are injected into webContents input-event; physical trackpad is separate QA. */
import { _electron } from 'playwright';
import { waitForState } from './wait-for-state.mjs';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { undergraduateSectionTimes } from '../shared/timetable.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-schedule-controls-')),
);
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, 'tests/fixtures/Sample-undergraduate.json'), 'utf8'),
);
const { summary } = await repo.importTimetable(sample);
await repo.saveTimetableSettings(summary.termID, {
  weekOneMonday: '2026-09-07T00:00:00+08:00',
  weekCount: 20,
  sectionTimes: [...undergraduateSectionTimes, { section: 12, startMinute: 1320, endMinute: 1380 }],
});
await repo.savePlan({
  title: '侧栏微调测试',
  startsAt: '2026-11-16T09:00:00+08:00',
  endsAt: '2026-11-16T10:00:00+08:00',
  deadline: '2026-11-18T21:00:00+08:00',
  hasExecutionTime: true,
  isAllDay: false,
  repeatRule: { frequency: 'weekly', interval: 1 },
});
const original = repo.state.tasks[0];
await repo.savePlan({
  title: '午夜边界测试',
  startsAt: '2026-11-16T00:00:00+08:00',
  endsAt: '2026-11-16T00:01:00+08:00',
  hasExecutionTime: true,
  isAllDay: false,
});
const source = path.join(root, '保留资料.txt');
await fs.writeFile(source, '课表移除后资料仍保留');
await repo.importFiles([source], { courseID: repo.state.courses[0].id });
await repo.saveAppearance({ appearance: 'light' });
await repo.close();
let app, page;
const errors = [],
  checks = [];
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const button = (name) => page.getByRole('button', { name, exact: true });
const side = () => page.locator('.timeline-selection');
const setting = () => page.getByRole('dialog', { name: '学期设置', exact: true });
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
async function jump(day) {
  await jumpScheduleDate(page, day);
}
async function choose(name) {
  await page.locator('.timeline-event').filter({ hasText: name }).first().click();
}
async function waitTime(start, end) {
  await page.waitForFunction(
    ({ start, end }) => {
      const item = [...document.querySelectorAll('.timeline-event.selected')][0];
      return (
        item?.getAttribute('data-start') === String(start) &&
        item?.getAttribute('data-end') === String(end)
      );
    },
    { start, end },
  );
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
async function wheel() {
  for (let i = 0; i < 6; i++)
    await page.locator('.timeline-day').first().dispatchEvent('wheel', {
      deltaX: 45,
      deltaY: 0,
      deltaMode: 0,
      bubbles: true,
      cancelable: true,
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
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setBounds({ width: 1260, height: 800 });
    w.show();
    w.focus();
  });
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await jump('2026-11-16');
  await check('Week filters leave a readable gap after each checkbox', async () => {
    const gaps = await page.locator('.schedule-kind-toggles label').evaluateAll((labels) =>
      labels.map((label) => {
        const text = document.createRange();
        text.selectNodeContents(label.lastChild);
        return (
          text.getBoundingClientRect().left -
          label.querySelector('input').getBoundingClientRect().right
        );
      }),
    );
    assert.equal(gaps.length, 2);
    assert.ok(gaps.every((gap) => gap >= 5));
  });
  await check(
    'Sidebar minute edges and whole-event moves commit only the selected recurrence',
    async () => {
      await choose(original.title);
      assert.equal(await side().locator(':scope > span').first().innerText(), '09:00 – 10:00');
      await side().getByRole('button', { name: '开始推迟1分钟', exact: true }).click();
      await waitTime(541, 600);
      await side().getByRole('button', { name: '结束提前1分钟', exact: true }).click();
      await waitTime(541, 599);
      await side().getByRole('button', { name: '整体推迟10分钟', exact: true }).click();
      await waitTime(551, 609);
      await side().getByRole('button', { name: '整体后一天', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('.schedule-workspace').dataset.day === '2026-11-17',
      );
      await waitTime(551, 609);
      assert.equal(await selectedScheduleDate(page), '2026-11-17');
      const task = (await snapshot()).state.tasks.find((t) => t.id === original.id);
      assert.equal(task.startsAt, original.startsAt);
      assert.equal(task.deadline, original.deadline);
      assert.deepEqual(task.repeatRule, original.repeatRule);
      assert.equal(task.exceptions.length, 1);
      await side().getByRole('button', { name: '整体前一天', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('.schedule-workspace').dataset.day === '2026-11-16',
      );
      await waitTime(551, 609);
      await side().getByRole('button', { name: '整体提前10分钟', exact: true }).click();
      await waitTime(541, 599);
      await side().getByRole('button', { name: '开始提前1分钟', exact: true }).click();
      await waitTime(540, 599);
      await side().getByRole('button', { name: '结束推迟1分钟', exact: true }).click();
      await waitTime(540, 600);
      await side().getByRole('button', { name: '编辑详情', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '编辑计划', exact: true });
      await editor.waitFor();
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'light' &&
          !document.querySelector('.appearance-curtain'),
      );
      const narrowCards = await page.locator('.timeline-event').evaluateAll((cards) =>
        cards
          .filter((card) => Number(card.dataset.lanes) > 1 && card.clientWidth < 70)
          .map((card) => ({
            titleHeight: card.querySelector('strong')?.getBoundingClientRect().height ?? 0,
            detailsHidden:
              !card.querySelector('.card-detail') ||
              getComputedStyle(card.querySelector('.card-detail')).display === 'none',
          })),
      );
      assert.ok(narrowCards.length > 0);
      assert.ok(narrowCards.every((card) => card.titleHeight > 0 && card.detailsHidden));
      assert.ok(
        await page
          .locator('.timeline-event .card-time')
          .evaluateAll((times) =>
            times.every((time) => getComputedStyle(time).whiteSpace === 'nowrap'),
          ),
      );
      await page.screenshot({ path: path.join(evidence, 'schedule-side-controls-light.png') });
      const before = (await snapshot()).revision;
      await side().getByRole('button', { name: '取消选中计划', exact: true }).click();
      assert.equal(await side().getByRole('button', { name: '编辑详情', exact: true }).count(), 0);
      assert.equal((await snapshot()).revision, before);
    },
  );
  await check(
    'Fixed locks and one-minute/day boundaries disable unsafe side controls',
    async () => {
      await choose('午夜边界测试');
      for (const name of ['开始提前1分钟', '开始推迟1分钟', '结束提前1分钟', '整体提前10分钟'])
        assert.equal(await side().getByRole('button', { name, exact: true }).isDisabled(), true);
      const selectedBeforeLockedClick = await page
        .locator('.timeline-event.selected')
        .getAttribute('data-event-id');
      await page.locator('.timeline-event[data-kind="course"]').first().click();
      assert.equal(
        await page.locator('.timeline-event.selected').getAttribute('data-event-id'),
        selectedBeforeLockedClick,
      );
      await page.getByLabel('编辑固定课程与计划', { exact: true }).check();
      await page.locator('.timeline-event[data-kind="course"]').first().click();
      assert.equal(
        await side().getByRole('button', { name: '开始推迟1分钟', exact: true }).isEnabled(),
        true,
      );
      await page.getByLabel('编辑固定课程与计划', { exact: true }).uncheck();
    },
  );
  await check(
    'Reference date/defaults/clear are local drafts; stale settings cannot overwrite newer data',
    async () => {
      const before = (await snapshot()).state.timetableTerms;
      await button('学期设置').click();
      await setting().getByText('按已知日期和周次推算', { exact: true }).click();
      await setting().getByLabel('参考日期', { exact: true }).fill('2026-09-20');
      await setting().getByLabel('参考周次', { exact: true }).fill('2');
      await setting().getByRole('button', { name: '应用推算日期', exact: true }).click();
      assert.equal(
        await setting().getByLabel('第一周周一（北京时间）', { exact: true }).inputValue(),
        '2026-09-07',
      );
      await setting().getByRole('button', { name: '清空作息', exact: true }).click();
      assert.equal(await setting().getByLabel('第12节结束时间', { exact: true }).inputValue(), '');
      await setting().getByRole('button', { name: '填入本科作息', exact: true }).click();
      assert.equal(
        await setting().getByLabel('第1节开始时间', { exact: true }).inputValue(),
        '08:00',
      );
      assert.equal(
        await setting().getByLabel('第11节结束时间', { exact: true }).inputValue(),
        '21:20',
      );
      assert.deepEqual((await snapshot()).state.timetableTerms, before);
      await setting().getByRole('button', { name: '取消', exact: true }).click();
      assert.deepEqual((await snapshot()).state.timetableTerms, before);
      await button('学期设置').click();
      await setting().getByRole('button', { name: '清空作息', exact: true }).click();
      await page.evaluate(() => window.teachshelf.createCourse({ name: '并发修改保留课程' }));
      await setting().getByRole('button', { name: '保存学期设置', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '资料库已变化' }).waitFor();
      assert.deepEqual((await snapshot()).state.timetableTerms, before);
      await button('关闭错误提示').click();
      await setting().getByRole('button', { name: '取消', exact: true }).click();
      await button('学期设置').click();
      await setting().getByRole('button', { name: '清空作息', exact: true }).click();
      await setting().getByRole('button', { name: '填入本科作息', exact: true }).click();
      await page.screenshot({ path: path.join(evidence, 'semester-default-controls.png') });
      await setting().getByRole('button', { name: '保存学期设置', exact: true }).click();
      await setting().waitFor({ state: 'hidden' });
      assert.deepEqual(
        (await snapshot()).state.timetableTerms[0].sectionTimes,
        undergraduateSectionTimes,
      );
    },
  );
  await check(
    'Electron native scroll phases settle at release and suppress trailing momentum; modals stay isolated',
    async () => {
      await jump('2026-11-16');
      await phase('gestureScrollBegin');
      await wheel();
      await page.waitForTimeout(160);
      assert.equal(
        await selectedScheduleDate(page),
        '2026-11-16',
        'native contact must not end on idle fallback',
      );
      await phase('gestureScrollEnd');
      await page.waitForFunction(
        () => document.querySelector('.schedule-workspace').dataset.day === '2026-11-23',
      );
      await wheel();
      await page.waitForTimeout(150);
      assert.equal(await selectedScheduleDate(page), '2026-11-23');
      await button('学期设置').click();
      await phase('gestureScrollBegin');
      await wheel();
      await phase('gestureScrollEnd');
      assert.equal(await selectedScheduleDate(page), '2026-11-23');
      await setting().getByRole('button', { name: '取消', exact: true }).click();
    },
  );
  await check(
    'Dark minimum window keeps side controls and semester actions visible and reachable',
    async () => {
      await jump('2026-11-16');
      await choose(original.title);
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.evaluate(async () => {
        const s = await window.teachshelf.snapshot();
        await window.teachshelf.saveAppearance(
          { appearance: 'dark' },
          { root: s.root, revision: s.revision },
        );
      });
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.querySelector('.appearance-curtain'),
      );
      assert.equal(await page.locator('vite-error-overlay').count(), 0);
      assert.ok(await page.locator('.workspace:visible').count());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await side().getByRole('button', { name: '编辑详情', exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(evidence, 'schedule-side-controls-dark.png') });
      await button('学期设置').click();
      await setting()
        .getByRole('button', { name: '移除此课表…', exact: true })
        .scrollIntoViewIfNeeded();
      const bounds = await setting()
        .getByRole('button', { name: '保存学期设置', exact: true })
        .boundingBox();
      assert.ok(bounds && bounds.y + bounds.height < 680);
      await page.screenshot({ path: path.join(evidence, 'semester-actions-dark.png') });
      await setting().getByRole('button', { name: '取消', exact: true }).click();
    },
  );
  await check(
    'Removing a timetable confirms, preserves courses/materials/plans and supports session undo',
    async () => {
      const before = await snapshot();
      const material = before.state.materials[0],
        bytes = await fs.readFile(path.join(before.root, material.storedPath));
      await button('学期设置').click();
      await setting().getByRole('button', { name: '移除此课表…', exact: true }).click();
      const confirmation = page.getByRole('dialog').filter({ hasText: '仅移除上课时段与学期设置' });
      await confirmation.getByRole('button', { name: '取消', exact: true }).click();
      assert.deepEqual((await snapshot()).state.timetableTerms, before.state.timetableTerms);
      await setting().getByRole('button', { name: '移除此课表…', exact: true }).click();
      await confirmation.getByRole('button', { name: '移除课表', exact: true }).click();
      await setting().waitFor({ state: 'hidden' });
      const after = await snapshot();
      assert.equal(after.state.timetableTerms.length, 0);
      assert.deepEqual(after.state.courses, before.state.courses);
      assert.deepEqual(after.state.materials, before.state.materials);
      assert.deepEqual(after.state.tasks, before.state.tasks);
      assert.deepEqual(await fs.readFile(path.join(after.root, material.storedPath)), bytes);
      await button('撤销上次课表修改').click();
      await waitForState(
        page,
        async () => (await window.teachshelf.snapshot()).state.timetableTerms.length > 0,
      );
      assert.deepEqual((await snapshot()).state.timetableTerms, before.state.timetableTerms);
    },
  );
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, rendererErrors: errors, evidence }));
} catch (error) {
  console.error('Renderer errors:', errors);
  await page
    ?.screenshot({ path: path.join(evidence, 'schedule-controls-failure.png') })
    .catch(() => {});
  throw error;
} finally {
  await app
    ?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()))
    .catch(() => {});
  await app?.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
}
