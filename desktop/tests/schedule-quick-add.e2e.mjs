import { jumpScheduleDate } from './schedule-ui.mjs';
/** Browser plugin not available: shipped Electron, real pointer input and isolated library. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-quick-ui-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const imported = await repo.importTimetable({
  name: '2026 秋季',
  courses: [
    {
      name: '数学',
      class_number: 'M01',
      teacher: '教师',
      classroom: '101',
      weeks: [1, 2, 3, 4],
      week_time: 1,
      start_time: 1,
      time_count: 0,
    },
  ],
});
await repo.saveTimetableSettings(imported.summary.termID, {
  weekOneMonday: '2026-11-09T00:00:00+08:00',
  weekCount: 4,
  sectionTimes: [
    { section: 1, startMinute: 480, endMinute: 530 },
    { section: 2, startMinute: 540, endMinute: 590 },
  ],
});
await repo.saveAppearance({ accentColor: '#3B72B8' });
await repo.close();
const checks = [],
  errors = [];
let app, page;
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const panel = () => page.getByRole('dialog', { name: '快捷添加', exact: true });
const toggle = () => page.getByLabel('允许快捷添加计划', { exact: true });
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    const s = await snapshot();
    if (predicate(s)) {
      await page.waitForFunction(
        () => !document.querySelector('.quick-plan-toggle input')?.disabled,
      );
      return s;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('snapshot condition timed out');
}
async function point(day, minute) {
  const column = page.locator(`.timeline-day[data-day="${day}"]`);
  const line = column.locator(`[data-minute="${minute}"]`);
  await line.scrollIntoViewIfNeeded();
  const box = await column.boundingBox(),
    row = await line.boundingBox();
  assert.ok(box && row);
  return { x: box.x + box.width / 2, y: row.y + 2 };
}
async function clickEmpty(day = '2026-11-10') {
  const p = await point(day, 480);
  await page.mouse.click(p.x, p.y);
}
async function closeClean() {
  await panel().getByRole('button', { name: '关闭', exact: true }).click();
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
  assert.match(await page.title(), /Teachshell/);
  assert.match(page.url(), /index.html/);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await jumpScheduleDate(page, '2026-11-10');
  await check(
    'Click an empty teaching cell, focus title and save actual period/color/location',
    async () => {
      await clickEmpty();
      await panel().waitFor();
      assert.match(await panel().innerText(), /08:00–08:50/);
      assert.equal(
        await page.getByLabel('快捷计划预设颜色').getAttribute('title'),
        '快捷计划预设颜色：晴空蓝',
      );
      assert.equal(await page.getByLabel('快捷计划颜色 HEX').inputValue(), '#3B72B8');
      assert.equal(
        await panel()
          .getByLabel('快捷计划名称')
          .evaluate((e) => e === document.activeElement),
        true,
      );
      assert.equal(
        await panel().getByRole('button', { name: '添加计划', exact: true }).isDisabled(),
        true,
      );
      await panel().getByLabel('快捷计划名称').fill('周视图快捷计划');
      await page.getByLabel('快捷计划地点').fill('图书馆');
      await page.getByLabel('快捷计划颜色 HEX').fill('bad');
      assert.equal(
        await panel().getByRole('button', { name: '添加计划', exact: true }).isDisabled(),
        true,
      );
      await page.getByLabel('快捷计划颜色', { exact: true }).fill('#123456');
      await page.getByLabel('快捷计划颜色 HEX').fill('123456');
      await page.screenshot({ path: path.join(evidence, 'quick-plan-light.png') });
      await panel().getByRole('button', { name: '添加计划', exact: true }).click();
      await panel().waitFor({ state: 'detached' });
      const s = await until((s) => s.state.tasks.length === 1),
        task = s.state.tasks[0];
      assert.equal(task.title, '周视图快捷计划');
      assert.equal(task.location, '图书馆');
      assert.equal(task.colorHex, '#123456');
      assert.equal(task.endsAt - task.startsAt, 50 * 60);
      assert.equal(task.completionRequired, false);
      assert.equal(
        await page.locator('.timeline-event').filter({ hasText: task.title }).count(),
        1,
      );
    },
  );
  await check(
    'Off switch prevents click creation while drag creation remains available',
    async () => {
      await toggle().uncheck();
      await until((s) => s.state.allowQuickPlans === false);
      await clickEmpty('2026-11-11');
      assert.equal(await panel().count(), 0);
      const p = await point('2026-11-11', 480),
        q = await point('2026-11-11', 540);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 8 });
      await page.mouse.up();
      const editor = page.getByRole('dialog', { name: '新建计划', exact: true });
      await editor.waitFor();
      await editor.getByRole('button', { name: '关闭', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      assert.equal((await snapshot()).state.tasks.length, 1);
    },
  );
  await check('Cancel is read-only; stale drafts cannot write after a library change', async () => {
    await toggle().check();
    await until((s) => s.state.allowQuickPlans === true);
    await clickEmpty('2026-11-11');
    await panel().waitFor();
    await closeClean();
    assert.equal((await snapshot()).state.tasks.length, 1);
    await clickEmpty('2026-11-11');
    await panel().getByLabel('快捷计划名称').fill('过期草稿');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
    // App menu shortcuts are intentionally ignored while a modal is open.
    assert.equal(await panel().getByLabel('快捷计划名称').inputValue(), '过期草稿');
    await panel().getByRole('button', { name: '关闭', exact: true }).click();
    const leave = page.getByRole('dialog', { name: '放弃快捷计划？', exact: true });
    await leave.waitFor();
    await leave.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await panel().getByLabel('快捷计划名称').inputValue(), '过期草稿');

    await page.evaluate(() => window.teachshelf.createCourse({ name: '外部更改' }));
    await panel().getByRole('button', { name: '添加计划', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '资料库或日程已变化' }).waitFor();
    assert.equal((await snapshot()).state.tasks.length, 1);
    await panel().getByLabel('快捷计划名称').fill('');
    await closeClean();
  });
  await check('IPC rejects unknown fields and wrong workspace without a write', async () => {
    const results = await page.evaluate(async () => {
      const api = window.teachshelf,
        s = await api.snapshot(),
        guard = { root: s.root, revision: s.revision };
      const input = {
        day: '2026-11-13',
        range: { start: 480, end: 530 },
        title: '禁止',
        location: '',
        colorHex: '#123456',
      };
      const rejects = async (fn) => {
        try {
          await fn();
          return false;
        } catch {
          return true;
        }
      };
      return [
        await rejects(() => api.createQuickPlan({ ...input, completionRequired: true }, guard)),
        await rejects(() => api.createQuickPlan(input, { ...guard, root: guard.root + '-other' })),
        await rejects(() => api.saveQuickPlanCreation('false', guard)),
      ];
    });
    assert.deepEqual(results, [true, true, true]);
    assert.equal((await snapshot()).state.tasks.length, 1);
  });
  await check(
    'Month and day remain functional; preference and saved plan survive reload',
    async () => {
      for (const name of ['计划月历视图', '计划日程视图']) {
        await page.getByRole('button', { name, exact: true }).click();
        assert.equal(await toggle().count(), 0);
      }
      await page.getByRole('button', { name: '查看课表', exact: true }).click();
      await toggle().uncheck();
      await until((s) => s.state.allowQuickPlans === false);
      await page.reload();
      await page.waitForSelector('.app-body');
      await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
      assert.equal(await toggle().isChecked(), false);
      assert.equal((await snapshot()).state.tasks.length, 1);
      await toggle().check();
      await until((s) => s.state.allowQuickPlans === true);
      await jumpScheduleDate(page, '2026-11-10');
    },
  );
  await check(
    'Minimum window dark quick-add layout fits with no overlay or console error',
    async () => {
      await page.evaluate(async () => {
        const s = await window.teachshelf.snapshot();
        await window.teachshelf.saveAppearance(
          { appearance: 'dark' },
          { root: s.root, revision: s.revision },
        );
      });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await clickEmpty('2026-11-11');
      await panel().waitFor();
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.querySelector('.appearance-curtain'),
      );
      const bounds = await panel().boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.y + bounds.height <= 680);
      assert.equal(await page.locator('vite-error-overlay').count(), 0);
      await page.screenshot({ path: path.join(evidence, 'quick-plan-dark.png') });
      await closeClean();
      assert.deepEqual(errors, []);
    },
  );
  console.log(JSON.stringify({ checks, errors, evidence }));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, 'quick-plan-failure.png') }).catch(() => {});
  console.log(await page?.locator('.schedule-workspace').innerText());
  throw error;
} finally {
  await app
    ?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()))
    .catch(() => {});
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
