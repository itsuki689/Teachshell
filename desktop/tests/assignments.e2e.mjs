import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { Repository } from '../electron/services/storage/repository.ts';
import { openWorkspace } from './workspace-navigation.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-assignments-')));
let app, page;
const screenshot = async (name) => {
  if (!process.env.TEACHSHELF_SCREENSHOT_DIR || !page) return;
  await fs.mkdir(process.env.TEACHSHELF_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(process.env.TEACHSHELF_SCREENSHOT_DIR, name + '.png'),
    scale: 'css',
  });
};
try {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  let courseID;
  try {
    await repo.importTimetable({
      name: '2026 秋学期',
      courses: [
        {
          name: '高等数学',
          class_number: 'MATH001',
          teacher: '张老师',
          classroom: '理科楼 101',
          weeks: [1, 2],
          week_time: 1,
          start_time: 1,
          time_count: 2,
        },
      ],
    });
    courseID = repo.state.courses[0].id;
    await fs.writeFile(path.join(root, '习题要求.txt'), '课堂要求');
    await repo.importFiles([path.join(root, '习题要求.txt')], { courseID });
    const common = { kind: '作业', hasExecutionTime: false, deadlineIsAllDay: false, courseID };
    await repo.savePlan({
      ...common,
      title: '微分练习',
      deadline: '2026-11-16T18:00:00+08:00',
      materialIDs: [repo.state.materials[0].id],
    });
    await repo.savePlan({
      ...common,
      title: '每周报告',
      deadline: '2026-11-17T19:00:00+08:00',
      repeatRule: { frequency: 'weekly', interval: 1, until: '2026-11-25T12:00:00+08:00' },
    });
    await repo.savePlan({ ...common, title: '课堂笔记', kind: '任务' });
    await repo.savePlan({
      ...common,
      title: '旧库归档',
      startsAt: 1,
      completedAt: 2,
      archivedAt: 2,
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
  page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(6500);
  await page.locator('.app-body').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.clock.setFixedTime(new Date('2026-11-16T07:30:00+08:00'));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  const sidebar = page.locator('.sidebar'),
    center = page.locator('.assignments'),
    today = page.locator('.today-workspace');
  const button = (name, parent = sidebar) => parent.getByRole('button', { name, exact: true });
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const status = (title) => center.getByLabel('作业状态 ' + title, { exact: true });
  const row = (title) => center.locator('.assignment-row').filter({ hasText: title });
  const statusIs = async (name, value) =>
    page.waitForFunction(
      ([name, value]) =>
        Array.from(document.querySelectorAll('.assignment-row select')).find(
          (s) => s.getAttribute('aria-label') === '作业状态 ' + name,
        )?.value === value,
      [name, value],
    );
  await button('作业中心').click();
  await center.locator('.assignment-row').first().waitFor();
  assert.equal(await center.locator('.assignment-row').count(), 3);
  assert.equal(await center.getByText('课堂笔记').count(), 0);
  await status('微分练习').selectOption('working');
  await statusIs('微分练习', 'working');
  await status('微分练习').selectOption('ready');
  await statusIs('微分练习', 'ready');
  await status('每周报告').first().selectOption('working');
  await statusIs('每周报告', 'working');
  assert.equal(await status('每周报告').last().inputValue(), 'notStarted');
  await button('关联资料 微分练习', center).click();
  await center.getByText('习题要求.txt', { exact: true }).waitFor();
  assert.ok(
    await center.locator('.assignment-list').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  );
  await screenshot('assignments');
  await button('待提交 1', center).click();
  assert.equal(await center.locator('.assignment-row').count(), 1);
  await status('微分练习').selectOption('complete');
  const confirm = dialog('确认作业已提交？');
  await button('取消', confirm).click();
  assert.equal(await status('微分练习').inputValue(), 'ready');
  await button('打开作业文件夹 微分练习', center).click();
  assert.equal(await page.getByLabel('作业所属课程', { exact: true }).inputValue(), courseID);
  console.log('PASS assignment progress, course folders, attachments and per-instance updates');
  await button('今日概览').click();
  await today.getByText('设置开学日期', { exact: true }).click();
  const settings = dialog('学期设置');
  await settings.getByLabel('第一周周一（北京时间）', { exact: true }).fill('2026-11-16');
  await button('填入本科作息', settings).click();
  await button('保存学期设置', settings).click();
  await today.getByText(/第 1 教学周/).waitFor();
  await today.getByText(/下节课/).waitFor();
  await screenshot('today-assignments');
  await button('打开课程资料 高等数学', today).click();
  await page.locator('.material-canvas').waitFor();
  await button('今日概览').click();
  await button('确认已提交 微分练习', today).click();
  await button('确认已提交', confirm).click();
  await button('撤销提交 微分练习', today).waitFor();
  assert.equal(await today.getByText('1 项待提交').count(), 0);
  await button('作业中心').click();
  await statusIs('微分练习', 'complete');
  await button('撤销上次计划修改', center).click();
  await statusIs('微分练习', 'ready');
  await button('新建作业', center).click();
  const editor = dialog('新建作业');
  await editor.getByLabel('计划名称', { exact: true }).fill('实验设计');
  await button('保存', editor).click();
  await row('实验设计').waitFor();
  await openWorkspace(page, '待完成计划');
  const list = page.locator('.plan-list-workspace');
  await button('标记已提交 微分练习', list).click();
  await button('取消', confirm).click();
  await button('标记已提交 每周报告', list).click();
  const group = dialog('完成计划');
  await group.getByText(/含未来各次/).waitFor();
  await button('确认已提交', group).waitFor();
  await button('返回', group).click();
  const exercise = list.locator('.plan-row').filter({ hasText: '微分练习' });
  const archive = dialog('归档计划');
  await button('归档计划', exercise).click();
  await archive.getByText(/暂停作业提醒/).waitFor();
  await button('返回', archive).click();
  await button('归档计划', exercise).click();
  await button('确认归档', archive).click();
  await exercise.waitFor({ state: 'detached' });
  await list.getByLabel('计划状态筛选', { exact: true }).selectOption('archived');
  await exercise.getByText('已完成待提交', { exact: true }).waitFor();
  assert.equal(await button('标记已提交 微分练习', exercise).isDisabled(), true);
  const restore = dialog('恢复归档计划');
  const old = list.locator('.plan-row').filter({ hasText: '旧库归档' });
  await button('恢复归档计划', old).click();
  await restore.getByText(/核对实际提交情况/).waitFor();
  await button('返回', restore).click();
  await button('恢复归档计划', exercise).click();
  await restore.getByText(/保留原作业进度/).waitFor();
  await button('恢复归档', restore).click();
  await exercise.waitFor({ state: 'detached' });
  await button('今日概览').click();
  await button('确认已提交 微分练习', today).waitFor();
  await button('作业中心').click();
  await statusIs('微分练习', 'ready');
  console.log(
    'PASS archiving pauses reminders without confirming submission; old archives and whole-series submission request review',
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS today term settings, next class, materials, explicit submission, undo and assignment creation',
  );
} catch (error) {
  await screenshot('assignment-failure').catch(() => {});
  throw error;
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
