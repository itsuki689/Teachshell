/** Exercise individual deadline settings in an isolated library without posting notifications. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { Repository } from '../electron/services/storage/repository.ts';
import { dateMs } from '../shared/model.ts';
import { waitForState } from './wait-for-state.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-deadlines-')));
const due = Math.floor(Date.now() / 60000) * 60000 + 3 * 86400000;
let app;
try {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  try {
    await repo.savePlan({
      title: '实验报告',
      kind: '作业',
      hasExecutionTime: false,
      showOnCalendar: false,
      deadline: new Date(due).toISOString(),
      deadlineIsAllDay: false,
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
  const errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.app-body').waitFor();
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const sidebar = page.locator('.sidebar');
  const dialog = page.getByRole('dialog', { name: '编辑计划', exact: true });
  const mode = dialog.getByLabel('截止提醒', { exact: true });
  const minutes = dialog.getByLabel('提前分钟数', { exact: true });
  const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
  const times = async () =>
    (await page.evaluate(() => window.teachshelf.reminderStatus())).upcoming.map((item) =>
      dateMs(item.fireAt),
    );
  const edit = async (expected) => {
    await button('编辑计划 实验报告').click();
    assert.equal(await mode.inputValue(), expected);
  };
  const save = async (expected) => {
    await button('保存', dialog).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await snapshot()).state.tasks[0].deadlineReminder, expected);
  };
  const toggle = async (enabled) => {
    await page.getByLabel('启用提醒', { exact: true }).setChecked(enabled);
    await waitForState(
      page,
      async (value) => (await window.teachshelf.snapshot()).state.reminders?.enabled === value,
      enabled,
    );
  };
  await button('待完成计划', sidebar).click();
  assert.deepEqual(await times(), [due - 30 * 60000]);
  await edit('inherit');
  await mode.selectOption('before');
  await minutes.fill('10081');
  assert.ok(await button('保存', dialog).isDisabled());
  await minutes.fill('47');
  if (process.env.TEACHSHELF_SCREENSHOT_DIR) {
    await fs.mkdir(process.env.TEACHSHELF_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.TEACHSHELF_SCREENSHOT_DIR, 'deadline-editor.png'),
      scale: 'css',
    });
  }
  await save(47);
  assert.deepEqual(await times(), [due - 47 * 60000]);
  await button('提醒', sidebar).click();
  await page
    .locator('.reminder-upcoming')
    .getByText(/单独设置.*47 分钟后截止/)
    .waitFor();
  assert.equal(await page.locator('.reminder-rule').count(), 3);
  await toggle(false);
  assert.deepEqual(await times(), []);
  await button('待完成计划', sidebar).click();
  await edit('before');
  assert.equal(await minutes.inputValue(), '47');
  await dialog.getByText(/提醒已暂停/).waitFor();
  await mode.selectOption('at');
  await save(0);
  assert.deepEqual(await times(), []);
  await button('提醒', sidebar).click();
  await toggle(true);
  assert.deepEqual(await times(), [due]);
  await button('待完成计划', sidebar).click();
  await edit('at');
  await mode.selectOption('off');
  await save('off');
  assert.deepEqual(await times(), []);
  await edit('off');
  await mode.selectOption('inherit');
  await save(undefined);
  assert.deepEqual(await times(), [due - 30 * 60000]);
  assert.deepEqual(errors, []);
  console.log('PASS Custom deadline timing, global pause, on-time, disabled and inherited alerts');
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
