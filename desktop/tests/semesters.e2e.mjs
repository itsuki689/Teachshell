/** Existing tagged courses stay in place. New semesters use separate, recoverable libraries. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { Repository } from '../electron/services/storage/repository.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-semesters-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR;
const springRoot = path.join(root, 'library');
const errors = [];
let app, page;
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const items = () => page.evaluate(() => window.teachshelf.semesterLibraries());
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const dialog = (name) => page.getByRole('dialog', { name, exact: true });
const manager = () => dialog('切换学期');
const choose = async () => {
  await button('切换学期').click();
  await manager().waitFor();
};
const active = (title) => button('切换学期').filter({ hasText: title }).waitFor();
const capture = async (name) => {
  if (!evidence) return;
  await fs.mkdir(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, name + '.png'), scale: 'css' });
};
async function launch() {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.locator('.app-body').waitFor();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
}
try {
  const repo = await Repository.open(springRoot, { create: true });
  try {
    await repo.createCourse({ name: '统计学', semester: '春' });
    await repo.createCourse({ name: '线性代数', semester: '实验课' });
    const courseID = repo.state.courses[0].id;
    await fs.writeFile(path.join(root, '讲义.txt'), 'preserved');
    await repo.importFiles([path.join(root, '讲义.txt')], { courseID });
    await repo.savePlan({
      title: '提交统计作业',
      courseID,
      kind: '作业',
      deadline: new Date(Date.now() + 86400000).toISOString(),
      deadlineIsAllDay: false,
      deadlineReminder: 60,
      hasExecutionTime: false,
      showOnCalendar: false,
    });
  } finally {
    await repo.close();
  }
  await launch();
  await active('默认学期');
  const original = await snapshot();
  const [spring] = await items();
  assert.equal(spring.root, springRoot);
  const filter = () => page.locator('.sidebar').getByLabel('学期', { exact: true });
  await filter().selectOption('春');
  await choose();
  await button('重命名 默认学期').click();
  await dialog('重命名学期').getByLabel('学期名称').fill('2026 春季');
  await button('保存名称').click();
  await active('2026 春季');
  await button('新建学期').click();
  const name = dialog('新建学期').getByLabel('学期名称');
  await name.fill('2026 春季');
  await button('创建并切换').click();
  await dialog('新建学期').getByRole('alert').filter({ hasText: '已存在' }).waitFor();
  assert.equal((await snapshot()).workspaceID, original.workspaceID);
  await name.fill('2026 秋季');
  await button('创建并切换').click();
  await active('2026 秋季');
  await page.locator('.today-workspace').getByText('今天暂无安排').waitFor();
  await capture('semester-empty');
  const fall = await snapshot();
  assert.notEqual(fall.workspaceID, original.workspaceID);
  assert.notEqual(fall.root, original.root);
  for (const key of ['courses', 'tasks', 'materials']) assert.equal(fall.state[key].length, 0);
  assert.deepEqual(
    await page.evaluate(async () => (await window.teachshelf.reminderStatus()).upcoming),
    [],
  );
  await assert.rejects(
    page.evaluate(
      ({ spring, workspace }) => window.teachshelf.switchSemesterLibrary(spring.id, workspace),
      { spring, workspace: original.workspaceID },
    ),
    /已切换/,
  );
  await page.evaluate(() => window.teachshelf.createCourse({ name: '离散数学' }));
  console.log(
    'PASS Existing tagged library, duplicate name, new empty semester and stale workspace guard',
  );
  await app.close();
  await launch();
  await active('2026 秋季');
  assert.equal((await snapshot()).root, fall.root);
  assert.deepEqual(
    (await snapshot()).state.courses.map((c) => c.name),
    ['离散数学'],
  );
  await button('AI 助手', page.locator('.sidebar')).click();
  const composer = page.getByLabel('给 AI 助手的消息');
  await composer.fill('未发送的草稿');
  await button('今日概览').click();
  await choose();
  await capture('semester-picker');
  await button('切换到 2026 春季').click();
  await button('取消', dialog('切换学期？')).click();
  assert.equal(await composer.inputValue(), '未发送的草稿');
  assert.equal((await snapshot()).root, fall.root);
  await button('切换到 2026 春季').click();
  await button('继续切换').click();
  await active('2026 春季');
  await page.locator('.today-workspace .upcoming').getByText('提交统计作业').waitFor();
  assert.equal(await composer.inputValue(), '');
  assert.equal(await filter().inputValue(), '');
  assert.deepEqual(
    (await snapshot()).state.courses.map((c) => c.name).sort(),
    ['统计学', '线性代数'].sort(),
  );
  assert.equal((await snapshot()).state.materials[0].id, original.state.materials[0].id);
  assert.equal((await snapshot()).state.tasks[0].deadlineReminder, 60);
  assert.equal((await page.evaluate(() => window.teachshelf.reminderStatus())).upcoming.length, 1);
  await capture('semester-spring');
  console.log(
    'PASS Last semester survives restart, unsent draft protected and previous courses and alerts restored',
  );
  const detached = fall.root + '-offline';
  await fs.rename(fall.root, detached);
  await choose();
  await button('切换到 2026 秋季').click();
  await manager().getByRole('alert').filter({ hasText: '暂不可用' }).waitFor();
  await assert.rejects(fs.stat(fall.root), { code: 'ENOENT' });
  assert.equal((await snapshot()).root, spring.root);
  await fs.rename(detached, fall.root);
  const occupied = await Repository.open(fall.root);
  try {
    await button('切换到 2026 秋季').click();
    await manager().getByRole('alert').filter({ hasText: '其他进程使用' }).waitFor();
    const current = await page.evaluate(() =>
      window.teachshelf.createCourse({ name: '原学期仍可写入' }),
    );
    assert.equal(current.root, spring.root);
    assert.equal(occupied.state.courses.length, 1);
    assert.equal((await items())[0].id, spring.id);
  } finally {
    await occupied.close();
  }
  await button('从列表移除 2026 秋季').click();
  await button('从列表移除', dialog('从列表移除学期？')).click();
  await button('切换到 2026 秋季').waitFor({ state: 'detached' });
  assert.equal((await items()).length, 1);
  await fs.access(path.join(fall.root, 'library.json'));
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, fall.root);
  await button('打开已有资料库…').click();
  await manager().waitFor({ state: 'detached' });
  await button('离散数学').waitFor();
  assert.equal((await snapshot()).root, fall.root);
  assert.equal((await items()).length, 2);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Offline and locked targets preserve the active library, removed shortcuts can be reopened',
  );
  // Hold the real settings publication until the main process has begun a
  // normal quit. It must wait for the switch and release both write locks.
  const settingsFile = path.join(root, 'app-data', 'desktop-settings.json');
  await app.evaluate(({ app }, file) => {
    const fs = process.getBuiltinModule('node:fs/promises');
    const original = fs.rename;
    fs.rename = async (from, to) => {
      if (to === file) {
        fs.rename = original;
        await new Promise((resolve) => {
          app.once('will-quit', () => setTimeout(resolve, 150));
          setImmediate(() => app.quit());
        });
      }
      return original(from, to);
    };
  }, settingsFile);
  const closed = app.waitForEvent('close', { timeout: 10000 });
  const workspace = (await snapshot()).workspaceID;
  await page.evaluate(
    ({ id, workspace }) => {
      void window.teachshelf.switchSemesterLibrary(id, workspace).catch(() => {});
    },
    { id: spring.id, workspace },
  );
  await closed;
  app = undefined;
  const saved = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
  assert.equal(saved.libraryPath, springRoot);
  assert.equal(saved.semesterLibraries[0].id, spring.id);
  for (const directory of [springRoot, fall.root])
    await assert.rejects(fs.stat(path.join(directory, '.desktop-writer.lock')), { code: 'ENOENT' });
  console.log('PASS Quitting during a switch waits for settings and releases both library locks');
} catch (error) {
  await capture('semester-failure').catch(() => {});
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
