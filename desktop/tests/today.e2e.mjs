/** Exercise the overview on a fixed Shanghai date in an isolated library. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { planDateTime } from './schedule-ui.mjs';
import { Repository } from '../electron/services/storage/repository.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-today-')));
let app;
try {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  try {
    await repo.savePlan({
      title: '课堂练习',
      startsAt: '2026-11-16T09:00:00+08:00',
      endsAt: '2026-11-16T10:00:00+08:00',
      deadline: '2026-11-16T17:00:00+08:00',
      hasExecutionTime: true,
      isAllDay: false,
      deadlineIsAllDay: false,
      repeatRule: { frequency: 'weekly', interval: 1 },
    });
    await repo.savePlan({
      title: '补交报告',
      startsAt: '2026-11-15T09:00:00+08:00',
      deadline: '2026-11-15T23:59:00+08:00',
      hasExecutionTime: false,
    });
    await repo.savePlan({
      title: '评阅' + '很长的课程名称'.repeat(12),
      startsAt: '2026-11-17T09:00:00+08:00',
      deadline: '2026-11-17T09:00:00+08:00',
      hasExecutionTime: false,
    });
  } finally {
    await repo.close();
  }
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.app-body');
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.clock.setFixedTime(new Date('2026-11-16T09:10:00+08:00'));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  const view = page.locator('.today-workspace');
  const button = (name, parent = view) => parent.getByRole('button', { name, exact: true });
  const today = button('今日概览', page.locator('.sidebar'));
  await today.click();
  await view.locator('.spotlight').getByText('课堂练习', { exact: true }).waitFor();
  await button('新建计划').click();
  const newPlan = page.getByRole('dialog', { name: '新建计划', exact: true });
  assert.equal(await planDateTime(newPlan, '开始').inputValue(), '2026-11-16T10:00');
  assert.equal(await planDateTime(newPlan, '结束').inputValue(), '2026-11-16T11:00');
  await button('取消', newPlan).click();
  await newPlan.waitFor({ state: 'detached' });
  assert.match(await view.locator('.spotlight').innerText(), /进行中/);
  assert.match(await view.locator('.progress').innerText(), /已完成 0 \/ 1/);
  assert.match(await view.locator('.overdue').innerText(), /补交报告/);
  assert.equal(await view.locator('.upcoming .entry').count(), 2);
  assert.ok(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  if (process.env.TEACHSHELF_SCREENSHOT_DIR) {
    await fs.mkdir(process.env.TEACHSHELF_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.TEACHSHELF_SCREENSHOT_DIR, 'today-minimum.png'),
      scale: 'css',
    });
  }
  const due = view.locator('.due');
  const agenda = view.locator('.agenda');
  const editor = page.getByRole('dialog', { name: '编辑计划', exact: true });
  await view.locator('.spotlight').click();
  assert.equal(await editor.getByLabel('计划名称', { exact: true }).inputValue(), '课堂练习');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+n' : 'Control+n');
  assert.equal(await page.getByRole('dialog').count(), 1);
  await button('取消', editor).click();
  await editor.waitFor({ state: 'detached' });
  console.log('PASS Today spotlight opens the selected plan and blocks workspace shortcuts');
  await button('标记完成（仅本次） 课堂练习', due).click();
  await button('恢复待完成（仅本次） 课堂练习', agenda).waitFor();
  assert.match(await view.locator('.progress').innerText(), /已完成 1 \/ 1/);
  assert.match(await view.locator('.spotlight').innerText(), /已逾期[\s\S]*补交报告/);
  assert.equal(await view.locator('.upcoming .entry').count(), 2);
  await button('恢复待完成（仅本次） 课堂练习', agenda).click();
  await button('标记完成（仅本次） 课堂练习', due).waitFor();
  await button('编辑计划 课堂练习', due).click();
  assert.equal(await editor.getByLabel('修改范围', { exact: true }).inputValue(), 'thisOccurrence');
  await button('取消', editor).click();
  await editor.waitFor({ state: 'detached' });
  console.log(
    'PASS Today actions update one occurrence and count it only once at minimum window size',
  );
  await button('查看日程').click();
  await page.locator('.schedule-workspace[data-view="agenda"][data-day="2026-11-16"]').waitFor();
  await today.click();
  await view.waitFor();
  await page.clock.setFixedTime(new Date('2026-11-16T16:01:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('.today-workspace[data-day="2026-11-17"]').waitFor();
  assert.match(await agenda.innerText(), /今天没有课程或日程/);
  assert.match(await due.innerText(), /评阅/);
  assert.match(await view.locator('.overdue').innerText(), /课堂练习/);
  await button('提醒').click();
  await page.getByRole('heading', { name: '提醒', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS Today follows Shanghai midnight and navigates to the current agenda and reminders',
  );
} finally {
  if (app) {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1;
      })
      .catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.rm(root, { recursive: true, force: true });
}
