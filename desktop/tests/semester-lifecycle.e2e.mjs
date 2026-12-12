/** Browser plugin not available. Exercise the real Electron renderer and IPC with disposable libraries. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { planAnchor, addPlanDays } from '../shared/plans.ts';
import { shanghaiDayKey } from '../shared/timetable.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-lifecycle-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR;
const errors = [];
let page, app;
const capture = async (name) => {
  if (!evidence) return;
  await fs.mkdir(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, name + '.png'), scale: 'css' });
};
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const modal = (name) => page.getByRole('dialog', { name, exact: true });
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const catalog = () => page.evaluate(() => window.teachshelf.listLibraries());
const picker = (modalName) =>
  button('切换资料库', page.locator('.sidebar')).filter({ hasText: modalName });
const reminder = (target) =>
  app.evaluate(({ BrowserWindow }, value) => {
    BrowserWindow.getAllWindows()[0].webContents.send('teachshelf:open-reminder', value);
  }, target);
try {
  const json = path.join(root, 'course.json');
  await fs.writeFile(
    json,
    JSON.stringify({
      name: '2026 秋季课程',
      courses: [{ name: '量子力学', week_time: 1, start_time: 1, time_count: 1, weeks: [1, 2] }],
    }),
  );
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || (msg.type() === 'warning' && /Vue warn/.test(msg.text())))
      errors.push(msg.text());
  });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.locator('.app-body').waitFor();
  assert.match(page.url(), /index\.html/);
  assert.match(await page.title(), /Teachshell/);
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  await app.evaluate(({ dialog, BrowserWindow }, file) => {
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showMessageBox = async (_window, options) => ({
      response: options.title === '课表导入预览' ? 1 : 0,
    });
  }, json);
  const [reading] = await catalog();
  await picker(reading.name).click();
  await button('新建资料库').click();
  const create = modal('新建资料库');
  await create.getByLabel('资料库名称').fill('2026 秋季');
  await create.getByRole('radio', { name: '学期资料库' }).check();
  await create.getByLabel('第一周周一').fill('2026-09-01');
  await create.getByLabel('教学周数').fill('18');
  await create.locator('select').selectOption('undergraduate');
  await create.getByLabel('创建后导入 JSON 课表').check();
  assert.equal(await create.getByLabel('设为当前学期').isChecked(), true);
  await button('创建并切换').click();
  await create.getByRole('alert').filter({ hasText: '周一' }).waitFor();
  assert.deepEqual(await catalog(), [reading]);
  await create.getByLabel('第一周周一').fill('2026-08-31');
  await button('创建并切换').click();
  await picker('2026 秋季').waitFor();
  await button('量子力学', page.locator('.sidebar')).waitFor();
  const [term] = (await snapshot()).state.timetableTerms;
  assert.equal(term.name, '2026 秋季课程');
  assert.equal(term.weekCount, 18);
  assert.equal(term.sectionTimes.length, 11);
  assert.equal(shanghaiDayKey(term.weekOneMonday), '2026-08-31');
  const [fall] = await catalog();
  assert.equal(fall.currentSemester, true);
  console.log(
    'PASS Semester wizard rejects an invalid start and applies dates, times and an imported school timetable',
  );
  const plan = {
    title: '课程报告',
    kind: '作业',
    deadline: '2026-10-30T17:00:00+08:00',
    hasExecutionTime: false,
    showOnCalendar: false,
    repeatRule: { frequency: 'weekly', interval: 1 },
  };
  const first = await page.evaluate((value) => window.teachshelf.savePlan(value), plan);
  const task = first.state.tasks[0];
  const target = {
    libraryID: fall.id,
    planID: task.id,
    originalDate: addPlanDays(planAnchor(task), 7),
  };
  await picker(fall.name).click();
  await button('切换到 ' + reading.name).click();
  await picker(reading.name).waitFor();
  await page.evaluate((value) => window.teachshelf.savePlan(value), {
    ...plan,
    content: '其他库的同名作业',
  });
  await button('AI 助手', page.locator('.sidebar')).click();
  const draft = page.getByLabel('给 AI 助手的消息');
  await draft.fill('未发送的草稿');
  await reminder(target);
  await button('取消', modal('切换资料库？')).click();
  assert.equal(await draft.inputValue(), '未发送的草稿');
  assert.equal((await snapshot()).root, reading.root);
  await reminder(target);
  await button('继续切换').click();
  const editor = modal('编辑计划');
  await editor.waitFor();
  assert.equal((await snapshot()).root, fall.root);
  assert.equal(await editor.getByLabel('计划名称').inputValue(), plan.title);
  assert.equal(await editor.getByLabel('修改范围').inputValue(), 'thisOccurrence');
  await editor.getByText(/原始发生日.*2026-11-06/).waitFor();
  await reminder(target);
  await button('关闭', editor).click();
  await button('查看提醒对应的计划').click();
  await editor.waitFor();
  await button('关闭', editor).click();
  console.log(
    'PASS Notification routes to the exact repeated occurrence in its own library and respects drafts and dialogs',
  );
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await picker(fall.name).click();
  const edit = modal('编辑资料库');
  await button('编辑 ' + fall.name).click();
  await edit.locator('select').selectOption('archived');
  await button('保存修改').click();
  await button('取消', modal('归档「' + fall.name + '」？')).click();
  assert.equal((await catalog())[0].currentSemester, true);
  await button('保存修改').click();
  await button('归档学期', modal('归档「' + fall.name + '」？')).click();
  await edit.waitFor({ state: 'detached' });
  assert.equal((await catalog())[0].archived, true);
  assert.match((await page.evaluate(() => window.teachshelf.reminderStatus())).status, /归档/);
  await modal('切换资料库').getByText('已打开', { exact: true }).waitFor();
  await capture('semester-archived');
  await button('编辑 ' + fall.name).click();
  await edit.locator('select').selectOption('current');
  await button('保存修改').click();
  await edit.waitFor({ state: 'detached' });
  assert.equal((await catalog())[0].currentSemester, true);
  assert.equal((await snapshot()).state.tasks[0].id, task.id);
  await button('关闭', modal('切换资料库')).click();
  assert.deepEqual(errors, []);
  console.log(
    'PASS Archive and resume preserve content and change reminder eligibility in a minimum dark window',
  );
} catch (err) {
  if (page) await capture('lifecycle-failure').catch(() => {});
  throw err;
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
