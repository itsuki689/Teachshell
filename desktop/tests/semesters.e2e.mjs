/** The sidebar switches both general and semester libraries without moving their contents. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
const settingsFile = path.join(root, 'app-data', 'desktop-settings.json');
const errors = [];
let app, page;
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const items = () => page.evaluate(() => window.teachshelf.listLibraries());
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const dialog = (name) => page.getByRole('dialog', { name, exact: true });
const manager = () => dialog('切换资料库');
const switcher = () => button('切换资料库', page.locator('.sidebar'));
const choose = async () => {
  await switcher().click();
  await manager().waitFor();
};
const active = async (title, kind) => {
  await switcher()
    .and(page.locator(`[aria-description^="${kind}"]`))
    .filter({ hasText: title })
    .waitFor();
  assert.equal(await switcher().textContent(), `资料库-“${title}”`);
  assert.equal(await switcher().locator('svg').count(), 0);
};
const allMaterials = () => page.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
const kindOption = (scope, name) => scope.getByRole('radio', { name, exact: true });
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
  const legacy = { id: randomUUID(), root: springRoot, name: '默认学期' };
  await fs.mkdir(path.dirname(settingsFile), { recursive: true });
  await fs.writeFile(
    settingsFile,
    JSON.stringify({ libraryPath: springRoot, semesterLibraries: [legacy] }),
  );
  await launch();
  await active('默认资料库', '普通资料库');
  await allMaterials();
  const original = await snapshot();
  const [spring] = await items();
  assert.equal(spring.id, legacy.id);
  assert.equal(spring.root, springRoot);
  assert.equal(spring.kind, 'general');
  assert.deepEqual(JSON.parse(await fs.readFile(settingsFile, 'utf8')).libraries, [spring]);
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const command = Menu.getApplicationMenu()
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.label === '切换资料库…');
    if (!command) throw new Error('Missing native library switcher');
    command.click(command, BrowserWindow.getAllWindows()[0]);
  });
  await button('关闭', manager()).click();
  await button('打开设置', page.locator('.titlebar')).click();
  await page.getByRole('tab', { name: '资料库', exact: true }).click();
  await page.getByText('默认资料库 · 普通资料库', { exact: true }).waitFor();
  await button('管理资料库').click();
  await button('关闭', manager()).click();
  await button('全部资料', page.locator('.sidebar')).click();
  await allMaterials();
  console.log(
    'PASS Upgrade preserves the original library ID and both menu and settings open the switcher',
  );
  await assert.rejects(
    page.evaluate(
      (workspace) => window.teachshelf.createLibrary('错误类型', 'unknown', workspace),
      original.workspaceID,
    ),
    /invalid_value|Invalid option/,
  );
  await assert.rejects(
    page.evaluate(
      ({ id, workspace }) => window.teachshelf.updateLibrary(id, '错误类型', 'unknown', workspace),
      { id: spring.id, workspace: original.workspaceID },
    ),
    /invalid_value|Invalid option/,
  );
  assert.deepEqual(await items(), [spring]);
  const filter = () => page.locator('.sidebar').getByLabel('学期标签', { exact: true });
  await filter().selectOption('春');
  await choose();
  await button('编辑 默认资料库').click();
  const edit = dialog('编辑资料库');
  await edit.getByLabel('资料库名称').fill('2026 春季');
  await button('保存修改', edit).click();
  await active('2026 春季', '普通资料库');
  await button('编辑 2026 春季').click();
  await kindOption(edit, '学期资料库').check();
  await button('保存修改', edit).click();
  await active('2026 春季', '学期资料库');
  assert.deepEqual(await items(), [{ ...spring, name: '2026 春季', kind: 'semester' }]);
  const converted = await snapshot();
  assert.equal(converted.workspaceID, original.workspaceID);
  assert.equal(converted.revision, original.revision);
  assert.equal(await filter().inputValue(), '春');
  console.log(
    'PASS Sidebar library types, invalid IPC kinds, rename and reclassification in place',
  );
  const create = dialog('新建资料库');
  const name = create.getByLabel('资料库名称');
  await button('新建资料库').click();
  assert.equal(await kindOption(create, '普通资料库').isChecked(), true);
  await name.fill('2026 春季');
  await button('创建并切换').click();
  await create.getByRole('alert').filter({ hasText: '已存在' }).waitFor();
  assert.equal((await snapshot()).workspaceID, original.workspaceID);
  await name.fill('课外阅读');
  await button('创建并切换').click();
  await active('课外阅读', '普通资料库');
  await allMaterials();
  const reading = await snapshot();
  assert.notEqual(reading.root, spring.root);
  assert.equal(reading.state.courses.length, 0);
  assert.equal((await items())[0].kind, 'general');
  await choose();
  await button('新建资料库').click();
  await kindOption(create, '学期资料库').check();
  await name.fill('2026 秋季');
  await capture('library-create');
  await button('创建并切换').click();
  await active('2026 秋季', '学期资料库');
  await page.locator('.today-workspace').getByText('今天暂无安排').waitFor();
  await capture('semester-empty');
  const fall = await snapshot();
  assert.notEqual(fall.root, reading.root);
  assert.notEqual(fall.workspaceID, original.workspaceID);
  assert.notEqual(fall.root, original.root);
  for (const key of ['courses', 'tasks', 'materials']) assert.equal(fall.state[key].length, 0);
  assert.deepEqual(
    await page.evaluate(async () => (await window.teachshelf.reminderStatus()).upcoming),
    [],
  );
  await assert.rejects(
    page.evaluate(
      ({ spring, workspace }) => window.teachshelf.switchLibrary(spring.id, workspace),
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
  await active('2026 秋季', '学期资料库');
  await page.locator('.today-workspace').waitFor();
  assert.ok(await button('后退').isDisabled());
  assert.equal((await snapshot()).root, fall.root);
  assert.deepEqual(
    (await items()).map((entry) => [entry.name, entry.kind]),
    [
      ['2026 秋季', 'semester'],
      ['课外阅读', 'general'],
      ['2026 春季', 'semester'],
    ],
  );
  assert.deepEqual(
    (await snapshot()).state.courses.map((c) => c.name),
    ['离散数学'],
  );
  await button('AI 助手', page.locator('.sidebar')).click();
  const composer = page.getByLabel('给 AI 助手的消息');
  await composer.fill('未发送的草稿');
  await button('今日概览').click();
  await choose();
  await button('切换到 课外阅读').waitFor();
  await capture('library-picker');
  await button('切换到 2026 春季').click();
  await button('取消', dialog('切换资料库？')).click();
  assert.equal(await composer.inputValue(), '未发送的草稿');
  assert.equal((await snapshot()).root, fall.root);
  await button('切换到 2026 春季').click();
  await button('继续切换').click();
  await active('2026 春季', '学期资料库');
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
  await choose();
  await button('切换到 课外阅读').click();
  await active('课外阅读', '普通资料库');
  await allMaterials();
  assert.equal((await snapshot()).root, reading.root);
  assert.equal(await page.locator('.today-workspace').count(), 0);
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  await page.waitForFunction(() => window.innerWidth <= 1020);
  assert.ok(await switcher().evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await capture('library-sidebar-minimum-dark');
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, spring.root);
  await choose();
  await button('打开已有资料库…').click();
  await active('2026 春季', '学期资料库');
  await page.locator('.today-workspace .upcoming').getByText('提交统计作业').waitFor();
  assert.ok(await button('后退').isDisabled());
  console.log('PASS General libraries open all materials and semester libraries open today');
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
  await button('从列表移除', dialog('从列表移除资料库？')).click();
  await button('切换到 2026 秋季').waitFor({ state: 'detached' });
  assert.equal((await items()).length, 2);
  await fs.access(path.join(fall.root, 'library.json'));
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, fall.root);
  await button('打开已有资料库…').click();
  await manager().waitFor({ state: 'detached' });
  await button('离散数学').waitFor();
  assert.equal((await snapshot()).root, fall.root);
  const reopened = await items();
  assert.equal(reopened.length, 3);
  assert.equal(reopened[0].kind, 'general');
  assert.deepEqual(errors, []);
  console.log(
    'PASS Offline and locked targets preserve the active library, removed shortcuts can be reopened',
  );
  // Hold the real settings publication until the main process has begun a
  // normal quit. It must wait for the switch and release both write locks.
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
      void window.teachshelf.switchLibrary(id, workspace).catch(() => {});
    },
    { id: spring.id, workspace },
  );
  await closed;
  app = undefined;
  const saved = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
  assert.equal(saved.libraryPath, springRoot);
  assert.equal(saved.libraries[0].id, spring.id);
  assert.equal(saved.libraries[0].kind, 'semester');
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
